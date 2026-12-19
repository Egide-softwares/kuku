# Architecture

Kuku is an offline-first web app. Each device keeps its own SQLite database, writes to it first, and syncs with Postgres when there is a connection.

## Components

```mermaid
flowchart LR
  subgraph device[Device]
    app[React app] <--> sqlite[(SQLite)]
  end
  subgraph server[Server]
    web[web: nginx and app files]
    gateway[gateway: nginx]
    auth[auth] 
    rest[rest: PostgREST]
    storage[storage]
    powersync[powersync]
    db[(db: Postgres)]
    push[push sender]
    backup[backup]
  end
  device -->|HTTPS| web
  web --> gateway
  web --> powersync
  gateway --> auth & rest & storage
  auth & rest & storage --> db
  db -->|logical replication| powersync
  push --> gateway
  backup --> db
  backup --> gateway
```

| Service | Responsibility |
| --- | --- |
| `web` | Serves the built app and routes API and sync requests. Takes the client's address from the `X-Forwarded-For` header of the proxy in front. Production only |
| `gateway` | Puts Auth, REST and Storage under one address, with the same paths as hosted Supabase |
| `auth` | Accounts, sessions, two-step login and emails. Asks the database who may sign up |
| `rest` | Uploads from devices, reports and server functions |
| `storage` | Photos, in a Docker volume |
| `powersync` | Streams permitted rows to each device |
| `db` | Records, access rules, business rules and scheduled jobs (`pg_cron`) |
| `migrate` | Applies new migrations and the sign-up settings, then exits |
| `push` | Encrypts waiting alerts and hands them to the browsers' push services |
| `backup` | Saves records and photos every night |
| `mail` | Catches email in development |

## Data flow

**Reading.** PowerSync follows Postgres through logical replication. `powersync/sync-streams.yaml` decides which rows reach which person, and screens query only the local database. Reports, the change log, invitations and phone numbers are read from the server and need a connection.

**What a phone keeps.** Three layers keep the local database small as the farm grows:

| Layer | What | How |
|---|---|---|
| Always on the phone | Farm setup, open batches with everything about them, the last 30 days of stock movements and farm care, open alerts and tasks, and the stock balances | `auto_subscribe` streams. The hourly job `app.refresh_phone_windows` clears `is_recent` after `phone_days` (30) |
| On demand | Older months of stock movements and farm care, and closed batches | Lists subscribe to `older_records` with a month, or `batch_history` with a batch, when their period reaches back. It needs internet once; the rows leave the phone 3 days after the page closes (`ON_DEMAND_TTL`) |
| Online only | Reports, long-range figures and the change log | Read from the server |

Workers keep 14 days (`history_days`) of the daily records of their own houses, as before.

**Stock balances.** `stock_balances` holds one row for the egg store, each feed and each medicine lot. Statement triggers on the movement tables recompute the changed rows from the stock views in the same transaction, so a phone receives a balance together with the movements it covers. A phone shows that balance plus the rows it recorded and has not uploaded yet (`received_at` is empty), minus what its own corrections replace. It never adds up older movements, so the stock is right however little history it holds.

**Writing.** A record is saved locally and joins the upload queue. `src/data/upload.ts` sends the queue in order through PostgREST. Database triggers then check each row, and derived rows, such as feed leaving the stock, are created on the server.

**Rejected records.** When the server refuses a record for good, it is kept in `sync_rejections` with the reason, and a manager sees it under Sync. Nothing disappears silently.

**Corrections.** Field records are append-only. A correction is a new row whose `corrects_id` names the old one. Two phones that work offline can therefore never overwrite each other, and live bird counts are sums of movements.

**Time.** `recorded_at` is the moment of writing and decides who may correct a record. The day something happened is stored separately and may be up to 7 days earlier.

## Security model

- **Row Level Security** applies to every table. Policies check a permission with `app.has_perm()`, never a role name. `role_permissions` maps roles to permissions.
- **Sync streams** repeat the same access rules for devices. `pnpm test:sync` compares both for every role.
- **Sign-up** is closed by default. Auth calls `app.before_user_created`, which accepts invited addresses and those in `FARM_OWNERS`. `create_farm` checks again.
- **Two-step login** is enforced in the database: once it is on, a session without the second step reads nothing.
- **Removed members** lose access at once. Their device clears itself when it next connects.
- **Separate accounts on shared phones** have their own local database and session. The optional PIN tells people apart and does not encrypt the data.
- **Keys:** the anon key is public. The service key bypasses the access rules and stays on the server with the push and backup services.

## Design decisions

Where the implementation departs from the [original design](database-and-access-rules.md):

- A transfer is one row with a destination house, so half a transfer cannot arrive.
- `bird_movements.event_at` is added, so a correction counts on the day of the original record.
- All movements of an open batch stay on the phone. Cutting them at 14 days would make the live count wrong.
- Feed given is a field of the daily record. A database trigger books it out of the feed stock.
- `egg_movements` has `adjusted_up` and `adjusted_down` in place of one `adjusted`, like the bird movements, so a quantity is never negative.
- Eggs enter the store through a database trigger, with the id of their collection. A phone can then count eggs that have not synced yet without counting them twice.
- Eggs on hold are worked out from the treatments and the day they were laid, on the phone as well as on the server, so a collection made offline is held at once. A treatment recorded offline also moves eggs the server already counted as free to on hold, until it syncs.
- Reports and the change log are read from the server and need internet, because phones hold only recent history.
- A correction of a daily record covers feed, water, temperature and remarks. Deaths are corrected as bird records.
- The server keeps `empty_since` on each house, because a worker's phone holds no past placements. A used house becomes "ready" through its checklist, not by choosing it.
- A phone holds the records of open batches only, treatments and vet advice included. When an owner or manager picks a period with older batches in it, the Eggs, house and Health pages fetch theirs, which needs internet once. For "All time" they wait for a tap, as that may be years of records.
- Stock movements and farm care older than 30 days leave phones. The egg store, feed and care lists open on the last 30 days, and fetch older months when the period reaches back.
- Litter can also be "checked", to record its condition without changing it. Manure that is still stored has no destination yet.
- People join by invitation: the owner invites an email address and sends the link. Somebody who already has an account signs in and accepts.
- A removed person's phone may connect once more, only to report waiting records and then clear itself. A phone that never reconnects keeps its copy, as the plan accepts.
- Phone numbers are not synced. They are read online, by owners and managers.
