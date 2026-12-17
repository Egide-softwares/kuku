# Kuku, the poultry farm app

Stages 1 to 6 of the plan, without SMS: an installable web app where people sign in, see only the houses their role allows, open batches, and record deaths, the daily round and egg collections with or without internet. The home screen shows today's tasks and missing records, and managers keep the egg store. Feeding and vaccination plans are dated from each batch's hatch date, and treatments put eggs on hold for their withdrawal period. Feed leaves the stock with each daily record, large stock changes wait for the owner, and alerts reach the right person inside the app and as push messages. Farm care covers manure, litter, cleaning and visitors, and a house that was not cleaned since its last batch refuses the next one. Owners, managers and viewers read reports with charts and export them as CSV and PDF, with a health summary of each batch for the vet. The owner can turn on two-step login, a change log shows who changed what, and records and photos are backed up every night. Records sync between phones when the connection returns. "Kuku" is a working name.

React, Vite and Tailwind on the phone, PowerSync for the local SQLite database and sync, Supabase (Postgres, Auth, REST, Storage) on the server.

## Start it

You need Docker with Compose, Node 22.12 or newer, and pnpm.

```bash
pnpm install
pnpm backend:up   # Postgres, Auth, REST, Storage, mail catcher, PowerSync, the push sender and the nightly backup in Docker. Creates .env the first time.
pnpm seed         # a demo farm with six accounts
pnpm dev          # http://localhost:5173
```

The demo accounts are listed at the top of [supabase/seed.sql](supabase/seed.sql).

| Address | What |
| --- | --- |
| http://localhost:5173 | App, development |
| http://localhost:4173 | App, built (`pnpm build && pnpm preview`). Only this one opens offline after a reload |
| http://localhost:54324 | Every email the app sends (confirmations, password resets) |
| localhost:54322 | Postgres. The password is in `.env` |

`pnpm backend:down` stops the services and keeps the data. `pnpm backend:reset` **deletes all local data** and starts again. `pnpm backend:logs` follows the logs. `pnpm backup` saves everything to `backups/` now, which also happens every night.

## Who may sign up

Two settings in `.env` decide it, and the server enforces them. Run `pnpm backend:up` after a change; it keeps the data.

| Setting | What it does |
| --- | --- |
| `ALLOW_NEW_FARMS` | `false`, the default: only invited people get an account. `true`: anybody may create an account and start a farm |
| `FARM_OWNERS` | Email addresses, with commas between them, that may create an account and a farm even when new farms are closed. Put the first owner here |

- People who were invited to a farm can always sign up. Under People the owner gets a link to send by WhatsApp or any other app. It works for one email address, once, for 14 days. Whoever signs up from it is in the farm as soon as they confirm their email.
- The owner of a farm can always add another one under My farms, and one person can be in several farms with a different role in each. Managers and workers can only start a farm of their own when new farms are open.

## Checks

| Command | What it checks |
| --- | --- |
| `pnpm lint`, `pnpm typecheck` | Code |
| `pnpm test` | Live count, dates, high-death rule, egg arithmetic, breed and feed targets, withdrawal dates, alert texts, the cleaning checklist, the formulas of the reports, CSV |
| `pnpm test:db` | Every role against every table, every database rule, and who may sign up |
| `pnpm test:sync` | What each role's device receives, the acceptance tests, a day and a treatment offline, feed stock, alerts, farm care, one week in Reports against paper records, two-step login, an encrypted push message from start to end, and photo access on real sync clients |
| `pnpm test:e2e` | The acceptance tests, a worker's day, eggs, tasks, plans, treatments, feed, alerts, farm care, reports and their files, filters on a farm with three years of records, two-step login and the main journeys in Chrome, phone size |
| `pnpm backup:test` | Makes a backup, restores it into a second, empty backend and compares every table, report and photo. Takes about a minute and removes the second backend again |
| `pnpm test:e2e:show` | The same, then opens a report where each test can be replayed step by step (macOS and Linux) |

`addYears` in `tests/fixture.mjs` gives a test farm three years of records, to see how lists behave on an old farm.

All but the first two rows need the backend running. They add their own test farms to the local database, because records cannot be deleted. `pnpm backend:reset` clears them. The browser tests reuse an app already running on port 4173, so run `pnpm build` first if you have one open.

## Try it on a phone

Offline storage needs HTTPS or `localhost`, so opening the computer's network address on a phone will not work. With an Android phone on a USB cable and USB debugging on:

```bash
pnpm build && pnpm preview
```

```bash
for p in 4173 54321 54325; do adb reverse tcp:$p tcp:$p; done
```

Then open http://localhost:4173 in Chrome on the phone. An iPhone needs a deployed test site, see [docs/deploying.md](docs/deploying.md).

## Where things are

- `supabase/migrations`: tables, access rules (RLS), triggers, functions. Never edit one that has been applied, add a new file.
- `powersync/sync-streams.yaml`: which rows each device receives. A change to who sees what is always made both here and in the RLS policies. `pnpm test:sync` compares them.
- `src/domain`: live count and farm rules, without any interface.
- `src/data`: local tables, queries, writes, upload queue.
- `src/components/list-filters.tsx`: the period and other filters above long lists, and "Show more". The choice is kept in the page's address, so it is still there after a reload or going back. A new list that grows with the farm should use it, with an index for its order in `src/data/schema.ts`.
- `src/features`: one file per screen. `src/components`: shared parts.
- `backup`: saves and restores records and photos, every night.
- `push`: the small program that sends waiting push messages. It shares its texts with the app.
- `src/i18n/locales`: all text, in English, Kinyarwanda (`rw.json`) and French (`fr.json`). `tests/languages.test.ts` fails when a text is missing in one of them. The device has its own language for the screens before sign-in, and each person has theirs in their profile. Rebuild the `push` container after changing a text of an alert.

Guides: [training.md](docs/training.md) for each role and for the weeks beside the paper records, [deploying.md](docs/deploying.md) for test and live sites, backups and what to do when something breaks, [data-protection.md](docs/data-protection.md) for what to check before real use.

## Guesses that still need an answer

[docs/open-questions-answers.md](docs/open-questions-answers.md) is not confirmed yet, so its defaults are used: about 2,000 birds and 3 workers, time zone Africa/Kigali, and sign-in by email. These were also chosen while building:

| Choice | Value | Where to change it |
| --- | --- | --- |
| High deaths in a day | over 0.5% of the birds, or over twice the 7-day average, and at least 3 | Settings (percentage), `src/domain/settings.ts` and the database trigger |
| History on a phone | 14 days for closed batches, everything for open ones | `app.refresh_windows` |
| Oldest record accepted without a flag | 7 days | `app.check_movement` |
| Written down on a later day | today and the 7 days before it, but not before the birds came in. Counting stock or birds is always of now, and so are medicine deliveries | `app.day_of` and `src/components/when.tsx` |
| Daily record is complete when | deaths are entered, even as zero. Feed, water and temperature are optional | `src/features/daily.tsx` |
| Missing daily record | shown the next day on the home screen | `src/features/home.tsx` |
| Same eggs counted twice | two people, same house, within 30 minutes | `app.check_egg_collection` |
| Eggs in the store | good and dirty ones. Broken eggs never enter | `app.store_collection` |
| Large change after counting the stock | over 5% of what is there, or over 50 kg of feed or 60 eggs, and every change to antibiotics: waits for the owner. Until then it does not count. Stock recorded as thrown away does not wait | `farm_settings`, `src/domain/settings.ts` and `app.needs_approval` |
| Feed for the day | live birds × the breed's grams for their age | `src/domain/feed.ts` and `app.target_at` |
| Little feed | more than 10% below that | `low_feed_pct` |
| Days of feed left | stock divided by the average use of the last 7 full days | `src/domain/feed.ts` and `app.low_feed` |
| Who is alerted, and from when | the specification's starting values | Alerts, Alert settings (owner) |
| Passed on to the owner | the next morning, once, if nobody took it on: missed vaccination or medicine, doubled deaths, drop in laying or water, low feed. Only the missed vaccination is in the specification | Alert settings |
| Times | morning 6:00, evening check 18:00, quiet from 21:00. Only many deaths and doubled deaths are sent at night | `app.setting` |
| Tray | 30 eggs | `src/domain/eggs.ts` |
| Cleaning checklist | six steps: litter and manure out, washed, feeders and water lines cleaned, repairs, disinfected, dry with fresh litter in. Product and dilution are needed for disinfecting | `src/domain/cleaning.ts` and `app.cleaning_steps` |
| House that needs cleaning | any house a batch has left, until every step is recorded on or after that day, in one or more records. A new house needs none, and the same batch may come back | `src/domain/cleaning.ts` and `app.needs_cleaning` |
| Rest between batches | two weeks. A shorter one only shows a warning | `src/domain/cleaning.ts` |
| Who reads visitors | owner, managers, and whoever wrote the visit down. Visits leave phones after 90 days and stay on the server | stage 5 migration |
| Photos | one size, at most 1280 pixels, without location data | `src/lib/photos.ts` |
| Vet advice on file | a visit, or a phone call or message with a photo of the vet's paper. Without the photo a treatment may start, but it is marked as missing the paper | stage 3 migration |
| Withdrawal period | the longer of the medicine's label and the vet's advice. Only newer advice on file shortens it | stage 3 migration |
| Last day of a withdrawal | still on hold. Eggs are free the day after | `src/domain/health.ts` and the stage 3 migration |
| Plan items from before a batch arrived | medicines and vaccines: ask the supplier. Others are left out | stage 3 migration |
| Plan items become tasks | 14 days ahead | stage 3 migration |
| The demo vaccination programme | an example only. The farm's vet must supply the real one | Plans |
| Laying percentage in reports | eggs divided by the birds in the evening, over days with eggs on record only. A day without any counts as not written down | `src/domain/reports.ts` |
| Feed per dozen eggs, feed conversion | only days that have both feed and eggs. Conversion needs weighed eggs | `src/domain/reports.ts` |
| Eggs per hen housed | eggs divided by the birds on the day of the first egg | `app.report_batch_totals` |
| Mortality from week 5 | deaths from day 28 on, divided by the birds alive then | `app.report_batch_totals` |
| Days and weeks | up to 31 days each day, beyond that each week. At most 400 days | `src/domain/reports.ts` and `farm_report` |
| Long lists | 20 to 50 records at a time. Collections open on 7 days, a house on 14, alerts and the change log on 30, visitors on 90, other lists on all time | `useListFilter` in each screen |
| Records stuck on a phone, no backup | alerts after 12 hours to managers, and after 2 days to the owner | Alert settings |
| Backups | every night at 2:00, one for each of the last 14 days | `docker-compose.yml` |
| Two-step login | offered to owners and managers, the owner is reminded on Home. Not forced | `src/features/two-step.tsx` |
| Viewer role | sees all houses and records, no phone numbers | RLS and sync streams |

## Where it differs from the design documents

- A transfer is one row with a destination house, so half a transfer cannot arrive.
- `bird_movements.event_at` is added, so a correction counts on the day of the original record.
- All movements of an open batch stay on the phone. Cutting them at 14 days would make the live count wrong.
- Feed given is a field of the daily record. A database trigger books it out of the feed stock.
- `egg_movements` has `adjusted_up` and `adjusted_down` in place of one `adjusted`, like the bird movements, so a quantity is never negative.
- Eggs enter the store through a database trigger, with the id of their collection. A phone can then count eggs that have not synced yet without counting them twice.
- Eggs on hold are worked out from the treatments and the day they were laid, on the phone as well as on the server, so a collection made offline is held at once.
- Reports and the change log are read from the server and need internet, because phones hold only recent history.
- A correction of a daily record covers feed, water, temperature and remarks. Deaths are corrected as bird records.
- The server keeps `empty_since` on each house, because a worker's phone holds no past placements. A used house becomes "ready" through its checklist, not by choosing it.
- A phone holds daily records of open batches only. When an owner or manager picks a period with older batches in it, the Eggs and house pages fetch theirs, which needs internet once.
- Litter can also be "checked", to record its condition without changing it. Manure that is still stored has no destination yet.
- People join by invitation: the owner invites an email address and sends the link. Somebody who already has an account signs in and accepts.
- A removed person's phone may connect once more, only to report waiting records and then clear itself. A phone that never reconnects keeps its copy, as the plan accepts.
- Phone numbers are not synced. They are read online, by owners and managers.

## Known limits

- An invitation is sent by the owner, as a link. The server does not email it.
- Reports cover one farm at a time, also for somebody with several.
- The PIN on a shared phone keeps people's records apart. It does not encrypt the data.
- Photos can be added to the daily record and to vet advice only. Seeing one again later needs internet.
- No SMS, by the owner's choice. A person without push messages sees alerts only when they open the app.
- On an iPhone, push messages need the app on the home screen first.
- Push messages have been tested with the tests' own push service and in Chrome on a computer, not yet through Google, Apple or Mozilla to a real phone.
- Cleaning counts by day. A cleaning recorded earlier on the same day the last birds left also counts.
- Visitor details are personal data. How long the server keeps them is still open, see [docs/data-protection.md](docs/data-protection.md).
- A phone that lost its second step needs a spare phone or somebody with access to the database.
- The restore was tested on this stack, not yet with a hosted Supabase project.
- Backups are not encrypted by the app. Keep them on an encrypted disk.
- Periods for workers stop at the 14 days their phones keep, and at 30 days for alerts and 90 for visitors for everyone.
- Flagged records cannot be marked as reviewed yet. They leave the home screen after 7 days.
- The tests have passed in browsers on a computer, not yet by hand on real phones. The plan's test for stage 2, a worker finishing a house in under a minute on their own phone, is still to be done.
