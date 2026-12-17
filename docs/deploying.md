# Deploying

Nothing is deployed yet, and these steps have not been run. They need a Supabase project, a PowerSync Cloud instance, a static host with HTTPS and any machine that runs two small Docker containers. Never run `supabase/seed.sql` on a hosted project.

## Test and live are two separate farms

| | Test | Live |
| --- | --- | --- |
| Supabase project, PowerSync instance, web address, push keys, backup folder | its own | its own |
| `VITE_APP_STAGE` | `test`: every page says that nothing here is real | empty |
| `VITE_DEBUG_TOOLS` | `true` is fine | `false` |
| Who signs in | anybody who is learning | the farm's people, each with their own account |

Every change goes to the test site first: migration, sync streams, app. Only when it works there does the same commit go to the live farm. Never copy live records to the test site, because they name people. Check [data-protection.md](data-protection.md) before the first real record.

## 1. Supabase

1. Create the project in the region closest to Rwanda that Supabase offers.
2. Run this in the SQL editor **before** the migrations, with a long random password kept in a password manager:

   ```sql
   create role powersync_role with replication bypassrls login password '<password>';
   ```

3. Apply the migrations: `supabase link`, then `supabase db push`. They use the Supabase CLI's own history table. Check that the `pg_cron` jobs `refresh-windows`, `check-alerts`, `tidy-alerts` and `refresh-care`, and the private storage bucket `photos` exist afterwards.
4. Under Authentication: keep email confirmation on, set the minimum password length to 8, set the site URL and the redirect URLs to the app's address, and connect an SMTP provider. The built-in mail service is only meant for trying things out.
5. Who may sign up: under Authentication, Hooks, turn on "Before user created" with the Postgres function `app.before_user_created`. Then set the same two values as in `.env`, see the README, in the SQL editor. New farms are closed until you do:

   ```sql
   select app.set_sign_up('false', 'first.owner@example.com');
   ```

   With the Docker services of this repository `ALLOW_NEW_FARMS` and `FARM_OWNERS` in `.env` do both.
6. Two-step login: under Authentication, Multi-factor, allow authenticator apps (TOTP) to be enrolled and verified.
7. Turn on the host's daily backups too. They are a second safety net only: [Supabase's backups do not contain the photos](https://supabase.com/docs/guides/platform/backups), so step 5 below is needed as well.

## 2. PowerSync

1. Create an instance and connect it to the project's **direct** Postgres address, not the pooler, as `powersync_role`.
2. Under client authentication, turn on Supabase Auth.
3. Deploy `powersync/sync-streams.yaml` as the sync configuration.

## 3. The app

Build with these variables, then publish `dist/`:

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | the project's URL |
| `VITE_SUPABASE_ANON_KEY` | the public (anon or publishable) key, never the service key |
| `VITE_POWERSYNC_URL` | the PowerSync instance's URL |
| `VITE_VAPID_PUBLIC_KEY` | the public key for push messages, see step 4 |
| `VITE_DEBUG_TOOLS` | `false` for the live farm |
| `VITE_APP_STAGE` | `test` on the test site, empty for the live farm |

The host must send every unknown path to `/index.html`, and must not cache `index.html` or `sw.js` for long, or phones will not receive updates.

## 4. Push messages

One small container has to run all the time. Any host that runs Docker will do, and it needs no open port.

1. Make a pair of keys once per site with `npx web-push generate-vapid-keys`. Keep the private key in a password manager. With a new pair, everybody has to turn messages on again.
2. Build it from the repository root: `docker build -f push/Dockerfile -t kuku-push .`
3. Run one copy with these variables, and leave `PUSH_TEST_URL` out:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | the project's URL |
| `SUPABASE_SERVICE_KEY` | the service key. It opens the whole database, so it belongs only here |
| `VITE_VAPID_PUBLIC_KEY` | the same public key as in the app |
| `VAPID_PRIVATE_KEY` | the private key |
| `VAPID_SUBJECT` | `mailto:` and an address the push services can write to |

Then turn messages on under Settings on a real Android phone and an iPhone, and press "Send a test".

## 5. Backups

A second small container saves all records, accounts and photos every night at 2:00 and keeps one for each of the last 14 days. It also needs no open port. Run it somewhere else than the database, on an encrypted disk: the files can be read by anyone who holds them.

1. Build it from the repository root: `docker build -f backup/Dockerfile -t kuku-backup .`
2. Run one copy with a folder mounted at `/backups` that user 1000 may write to, and these variables:

| Variable | Value |
| --- | --- |
| `BACKUP_DB_URL` | the **direct** or session address of the database, as `postgres`, with `?sslmode=require` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | as for push messages. Used to read the photos and to tell the app that it worked |
| `BACKUP_AT`, `BACKUP_TIME_ZONE`, `BACKUP_KEEP` | only to change 02:00, Africa/Kigali and 14 |

3. Copy the folder to another place once a week, for example an external disk at the owner's home.

The app shows the last backup under Sync, and alerts the owner when none has worked for two days. The backup does not contain the keys and passwords of the servers: keep those in a password manager.

### Restoring

`pnpm backup:test` tries all of this on your computer, beside the normal local backend, and compares every table, every report and every photo. Run it after each change to the database. For a real restore:

1. Create a new Supabase project and do steps 1.2 to 1.6, with the app version the backup was made with (`version` in its `manifest.json` is the last migration).
2. Run the backup container once with the new project's addresses: `docker run --rm … kuku-backup node restore.ts latest`. It refuses a database that already holds a farm.
3. Connect PowerSync to the new database, and build the app with the new addresses.
4. Everybody signs in again, with their old password and second step. Records that were still waiting on a phone belong to the old address: before switching, let every phone sync if the old server still answers.

## 6. When something goes wrong

| What | Where you see it |
| --- | --- |
| A phone's records have waited for 12 hours, or the server refused one | An alert to the manager, and Sync on the manager's phone |
| An error in the app | Sync, "Problems in the app", for managers. Details with the place in the code are in the table `app_errors` for 90 days |
| No backup for two days | An alert to the owner |
| The server itself is down | Nothing inside the app can tell. Point a free uptime monitor at the app's address and at `<project URL>/auth/v1/health` |
| Somebody lost the phone with their codes | They use their spare phone. Without one, check who is asking, then delete their rows in `auth.mfa_factors` in the SQL editor. The password alone works again, and they turn two-step login on anew |

## 7. Before real data

1. Turn on two-step login for the owner, with a spare phone.
2. Try one restore.
3. Go through [training.md](training.md) with everybody, and keep the paper records for the first 2 to 4 weeks.

Run both acceptance tests from the build plan by hand on two real phones, one of them an iPhone if any worker has one, and write the results in the build plan.

When a release changes both the database and the app, apply the migration first and keep it compatible with the previous app version: phones in the field may upload old records days later.
