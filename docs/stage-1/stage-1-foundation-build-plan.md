# Stage 1 foundation build plan

Dec 16, 2026

## Scope

Stage 1 delivers an installable, offline-first app where people log in, see only the houses their role allows, open batches, and record bird movements that sync correctly between phones. It is done when the two acceptance tests below pass, and stage 2 (daily work) does not start before then. The spec puts sync first because it is the riskiest part.

**In stage 1**

- Email login through Supabase Auth, with a personal PIN to switch users on a shared phone
- Farms, members, the Owner, Manager, Worker and Viewer roles, and named permissions
- House assignments that decide which houses a worker can see
- Houses, breeds (ISA Brown seeded), batches, batch placements and bird movements
- Live count calculated from movements, never typed in
- Installable PWA that opens and records without internet
- PowerSync sync with a visible sync status, and RLS on every write
- Audit log trigger and the block on hard deletes
- Separate test and live Supabase projects

**Left for later stages**

- Daily record screen, eggs, Today list (stage 2)
- Plans, tasks, treatments (stage 3); feed, push and SMS alerts (stage 4)
- Manure, cleaning, visitors (stage 5); reports and backups (stage 6)

Stage 1 records deaths through a plain movement form. The one-minute daily entry screen is stage 2 work.

## Architecture

One React, Vite and TypeScript app reads and writes a SQLite database on the device through PowerSync, and PowerSync syncs it with Postgres on Supabase whenever there is internet. Screens never wait on the network.

![Every write lands on the phone first, then syncs](stage-1-architecture.png)

Writes flow right and down: the screen writes locally, the upload queue sends the record to Postgres, and RLS accepts or rejects it. Reads flow back up: Postgres changes replicate to the PowerSync Service, which sends each device only the rows its Sync Streams allow.

| Part | Choice |
| --- | --- |
| App | React, Vite, TypeScript |
| Installable app | vite-plugin-pwa |
| Design | Tailwind CSS, shadcn/ui |
| Device database | SQLite through the PowerSync web SDK |
| Server | Supabase Postgres, Auth and Storage |
| Tests | Vitest for logic, pgTAP or SQL tests for RLS, Playwright for two-browser sync tests |

## Data model, roles and sync rules

Stage 1 builds 13 tables, and every one carries `id` (UUID made on the device), `farm_id`, `created_by` and `created_at`. Field records also carry `recorded_at`, `received_at`, `corrects_id` and `correction_reason`.

| Table | Stage 1 fields | Syncs to |
| --- | --- | --- |
| farms | name, location, time zone | All members |
| profiles | full name, phone, language | Self; members of the same farm see names |
| farm\_members | user, role, status | Self; Owner and Manager see all |
| roles, permissions, role\_permissions | role name, permission code | All members (reference data) |
| house\_assignments | user, house, start date, end date | Self; Owner and Manager see all |
| houses | name, type, capacity, status | Assigned houses for Workers; all for others |
| breeds | name, supplier, guide version | All members |
| batches | code, breed, source, arrival type, hatch date, estimated flag, arrival date, opening count, status | Batches placed in a visible house |
| batch\_placements | batch, house, start date, end date | Rows for visible houses |
| bird\_movements | batch, house, type, quantity, cause, transfer ID | Rows for visible houses; Workers get open batches only |
| audit\_log | user, action, table, record, old and new value, time | Server only in stage 1 |

**Live count.** A Postgres view and a shared TypeScript function both compute: placed + transfers in − transfers out − deaths − culls − removals ± adjustments. The device computes it from its local SQLite copy, so it is right offline and converges once every movement arrives. Workers hold every movement of the open batches in their houses, a few hundred rows per batch, so no server snapshot is needed.

**Permissions.** The code checks named permissions such as `batch.open` or `movement.record`, never role names. A `has_permission(farm_id, code)` SQL function backs RLS, and the same codes ship to the device for screen hiding. Stage 1 seeds the permissions from the spec's role table that touch houses, batches, users and movements.

**Where access is enforced.**

1. Screens hide what the user cannot do.
2. Sync Streams decide what reaches each device. PowerSync now marks Sync Rules as deprecated, so stage 1 starts on Sync Streams (config edition 3).
3. Supabase RLS checks every write on the server. RLS does not filter PowerSync downloads, so streams repeat the read rules and both are tested per role.

**Example stream for Workers' houses**

```yaml
config:
  edition: 3
streams:
  my_houses:
    auto_subscribe: true
    query: >
      SELECT * FROM houses WHERE id IN (
        SELECT house_id FROM house_assignments
        WHERE user_id = auth.user_id()
          AND (end_date IS NULL OR end_date >= current_date))
```

Managers and Owners get a separate stream keyed on `farm_members.role`. The final queries are drafted in step 4 and reviewed before use.

**Database rules in stage 1.** Quantities are never negative. A transfer writes linked out and in movements, or neither. A house has at most one open placement. Hard deletes are blocked for app roles. Deaths that push the count below zero are kept and flagged, not rejected, because another phone may still hold an earlier placement.

## Build steps

Stage 1 runs in nine steps, in order, and each ends with something that can be checked. Sync is wired in step 5, before any real screens, so the riskiest part is proven early.

1. **Project and environments.** Create the repo with React, Vite and TypeScript, Tailwind and shadcn/ui, ESLint, Vitest and Playwright. Create two Supabase projects (test and live) and two PowerSync instances. Translation files (English first, Kinyarwanda and French slots) from day one.
   - Check: the empty app builds and deploys to a test URL.
2. **Database schema.** SQL migrations for the 13 tables, the constraints, the live-count view, the audit-log trigger and the hard-delete block. Seed ISA Brown and the four roles with their permissions.
   - Check: migration tests prove a negative quantity, a half transfer and a hard delete are each refused.
3. **Login and roles.** Supabase Auth email login, a `has_permission()` function, RLS policies on every table, and a profile and farm-member screen for the Owner. The last owner cannot be removed or downgraded.
   - Check: an RLS test suite runs each write as Owner, Manager, Worker and Viewer and matches the spec's role table.
4. **Sync Streams.** Write the streams for each role and deploy them to the test PowerSync instance.
   - Check: a stream test logs in as each role and lists the rows it receives.
5. **Device database and sync.** PowerSync web SDK with its schema, the Supabase upload connector, UUIDs made on the device, `recorded_at` set on the device and `received_at` set by the server. Rejected uploads go to a local "needs attention" list, never dropped.
   - Check: a record made offline appears on the server after reconnecting.
6. **Houses and batches screens.** House list and form, batch open form (arrival type, hatch date, estimated flag, opening count), placement into a house with the capacity rule, transfer, and a plain movement form for deaths, culls and removals. The live count shows on every batch.
   - Check: open a batch, record 5 deaths, see the count drop by 5 offline.
7. **Installable PWA.** vite-plugin-pwa with a manifest, icons and an offline app shell. Request persistent storage. Show sync status (up to date, N waiting, needs attention) and the last sync time. Block logout while records wait to sync.
   - Check: install on Android Chrome and iPhone Safari, then open in airplane mode.
8. **Shared phones and removed users.** Per-user PIN to switch between users already logged in on the device. When a member is removed, their token stops syncing and local data is wiped on the next connection.
   - Check: a removed worker's phone holds no farm data after it reconnects.
9. **Acceptance tests.** Run both tests below, by hand on two real phones and as automated Playwright tests, and record the results in this doc.

Code changes start only after this plan is approved.

## Acceptance tests

Stage 1 passes only when both tests pass on two real phones and in the automated suite. Each is run against the test environment.

### Test 1: two offline phones converge on the right live count

**Setup.** Batch B1 is placed in House H1 with 1,000 birds. Worker A and Manager M are both assigned or allowed to see H1. Phone A and Phone M have synced and show 1,000.

| Step | Phone A | Phone M | Expected |
| --- | --- | --- | --- |
| 1 | Airplane mode on | Airplane mode on | Both show 1,000 |
| 2 | Record 5 deaths |  | A shows 995; status "1 record waiting" |
| 3 |  | Record 3 deaths, then 2 culls | M shows 995; status "2 records waiting" |
| 4 | Record 1 death |  | A shows 994 |
| 5 | Reconnect |  | Server holds 2 movements from A; A shows 994 |
| 6 |  | Reconnect | Server holds all 4 movements |
| 7 | Wait for sync | Wait for sync | Both phones and the server view show 989; status "up to date" |

**Passes when** both phones and the server show 989 (1,000 − 5 − 3 − 2 − 1), every movement keeps its device UUID, `recorded_at` and `received_at`, and no record is lost or duplicated.

**Also run:** reconnect in the reverse order; reconnect at the same moment; and a variant where B1 opens with 5 birds and both phones record 4 deaths, which must keep both records and flag the batch for the manager instead of rejecting one.

**Why this works.** Each death is a new row, never an edit to a total, so the last-write-wins default in the PowerSync connector never applies.

### Test 2: a worker's phone holds no unassigned house data

**Setup.** The farm has houses H1, H2 and H3, each with an open batch and movements. Worker W is assigned to H1 only.

1. Log in as W on a clean phone and let it sync.
2. Inspect the local database (PowerSync's SQLite file through a debug screen in the test build, or the browser's storage in Playwright).
3. Assign W to H2 and let it sync again.
4. End W's assignment to H1 and let it sync again.
5. Remove W from the farm, then reconnect the phone.

**Passes when:**

- [ ] After step 1, the local `houses`, `batch_placements`, `batches` and `bird_movements` tables hold only H1 rows. A count of rows whose house is not H1 returns 0.
- [ ] After step 3, H2 rows appear; H3 rows still return 0.
- [ ] After step 4, H1 rows are gone from the device.
- [ ] After step 5, the device holds no farm rows at all and sync is refused.
- [ ] Through the API, a write by W to an H3 batch is refused by RLS.

The automated version repeats step 1 for each role: a Viewer receives everything readable but writes nothing, and a Manager and Owner receive all houses.

## Risks and open questions

The biggest risk is the read rules drifting apart: Sync Streams and RLS are written separately, so a change to one can leak or block data silently. Both are covered by the per-role tests in steps 3 and 4, and those tests run on every change.

| Risk | What could happen | Plan |
| --- | --- | --- |
| Streams and RLS drift | A worker downloads a house they cannot write to, or the reverse | One role matrix in code drives both test suites |
| Browser clears storage | Unsynced records are lost on a phone low on space | Persistent storage request, sync whenever online, logout blocked while records wait |
| iPhone limits | Storage and push work only after the app is added to the home screen | Install guide shown on first open in Safari |
| Removed user keeps data offline | A phone that never reconnects keeps its copy | Accept as a known limit; short token lifetime limits sync, wipe on next connect |
| Sync Streams are newer than Sync Rules | Fewer examples and possible changes | Pin the PowerSync service and SDK versions; read the changelog before upgrades |

**Questions for you before step 1**

- [ ] Should the repository live on your GitHub account? I'll need it connected to open pull requests.
- [ ] Do you already have a Supabase account and a PowerSync Cloud account, or should I list the sign-up steps?
- [ ] Which phones will the two test devices be (Android, iPhone, or one of each)?
- [ ] Is email login right for workers, or do they need phone-number login by SMS?
- [ ] How many houses and workers should the test data hold? The spec leaves this open.

## Sources

- [PowerSync Sync Streams](https://docs.powersync.com/sync/streams) and the [migration guide from Sync Rules](https://docs.powersync.com/sync/streams/migration)
- [PowerSync: RLS and Sync Streams with Supabase](https://docs.powersync.com/integrations/supabase/rls-and-sync-streams)
- Poultry farm management system specification (project files)
