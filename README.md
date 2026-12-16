# Kuku, the poultry farm app

Stages 1 to 3 of the plan: an installable web app where people sign in, see only the houses their role allows, open batches, and record deaths, the daily round and egg collections with or without internet. The home screen shows today's tasks and missing records, and managers keep the egg store. Feeding and vaccination plans are dated from each batch's hatch date, and treatments put eggs on hold for their withdrawal period. Records sync between phones when the connection returns. "Kuku" is a working name.

React, Vite and Tailwind on the phone, PowerSync for the local SQLite database and sync, Supabase (Postgres, Auth, REST, Storage) on the server.

## Start it

You need Docker with Compose, Node 22.12 or newer, and pnpm.

```bash
pnpm install
pnpm backend:up   # Postgres, Auth, REST, Storage, mail catcher and PowerSync in Docker. Creates .env the first time.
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

`pnpm backend:down` stops the services and keeps the data. `pnpm backend:reset` **deletes all local data** and starts again. `pnpm backend:logs` follows the logs.

## Checks

| Command | What it checks |
| --- | --- |
| `pnpm lint`, `pnpm typecheck` | Code |
| `pnpm test` | Live count, dates, high-death rule, egg arithmetic, breed targets, withdrawal dates |
| `pnpm test:db` | Every role against every table, and every database rule |
| `pnpm test:sync` | What each role's device receives, the acceptance tests, a day and a treatment offline, and photo access on real sync clients |
| `pnpm test:e2e` | The acceptance tests, a worker's day, eggs, tasks, plans, treatments and the main journeys in Chrome, phone size |
| `pnpm test:e2e:show` | The same, then opens a report where each test can be replayed step by step (macOS and Linux) |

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
- `src/features`: one file per screen. `src/components`: shared parts.
- `src/i18n/locales`: all text. Kinyarwanda (`rw.json`) and French (`fr.json`) are empty. A language appears in Settings once its file has text.

## Guesses that still need an answer

[docs/open-questions-answers.md](docs/open-questions-answers.md) is not confirmed yet, so its defaults are used: about 2,000 birds and 3 workers, time zone Africa/Kigali, and sign-in by email. These were also chosen while building:

| Choice | Value | Where to change it |
| --- | --- | --- |
| High deaths in a day | over 0.5% of the birds, or over twice the 7-day average, and at least 3 | Settings (percentage), `src/domain/settings.ts` and the database trigger |
| History on a phone | 14 days for closed batches, everything for open ones | `app.refresh_windows` |
| Oldest record accepted without a flag | 7 days | `app.check_movement` |
| Daily record is complete when | deaths are entered, even as zero. Feed, water and temperature are optional | `src/features/daily.tsx` |
| Missing daily record | shown the next day on the home screen | `src/features/home.tsx` |
| Same eggs counted twice | two people, same house, within 30 minutes | `app.check_egg_collection` |
| Eggs in the store | good and dirty ones. Broken eggs never enter | `app.store_collection` |
| Large change to the egg store | over 5% of what is there: saved and flagged. Owner approval comes with stage 4 | `app.check_egg_movement` |
| Tray | 30 eggs | `src/domain/eggs.ts` |
| Photos | one size, at most 1280 pixels, without location data | `src/lib/photos.ts` |
| Vet advice on file | a visit, or a phone call or message with a photo of the vet's paper. Without the photo a treatment may start, but it is marked as missing the paper | stage 3 migration |
| Withdrawal period | the longer of the medicine's label and the vet's advice. Only newer advice on file shortens it | stage 3 migration |
| Last day of a withdrawal | still on hold. Eggs are free the day after | `src/domain/health.ts` and the stage 3 migration |
| Plan items from before a batch arrived | medicines and vaccines: ask the supplier. Others are left out | stage 3 migration |
| Plan items become tasks | 14 days ahead | stage 3 migration |
| Change to medicine stock | saved and flagged. Owner approval comes with stage 4 | stage 3 migration |
| The demo vaccination programme | an example only. The farm's vet must supply the real one | Plans |
| Viewer role | sees all houses and records, no phone numbers | RLS and sync streams |

## Where it differs from the design documents

- A transfer is one row with a destination house, so half a transfer cannot arrive.
- `bird_movements.event_at` is added, so a correction counts on the day of the original record.
- All movements of an open batch stay on the phone. Cutting them at 14 days would make the live count wrong.
- Feed given is a field of the daily record for now. It moves to the feed stock in stage 4.
- `egg_movements` has `adjusted_up` and `adjusted_down` in place of one `adjusted`, like the bird movements, so a quantity is never negative.
- Eggs enter the store through a database trigger, with the id of their collection. A phone can then count eggs that have not synced yet without counting them twice.
- Eggs on hold are worked out from the treatments and the day they were laid, on the phone as well as on the server, so a collection made offline is held at once.
- A correction of a daily record covers feed, water, temperature and remarks. Deaths are corrected as bird records.
- People join by invitation: the owner invites an email address, the person signs up with it and accepts.
- A removed person's phone may connect once more, only to report waiting records and then clear itself. A phone that never reconnects keeps its copy, as the plan accepts.
- Phone numbers are not synced. They are read online, by owners and managers.

## Known limits

- The PIN on a shared phone keeps people's records apart. It does not encrypt the data.
- Photos can be added to the daily record and to vet advice only. Seeing one again later needs internet.
- Alerts show inside the app. SMS and push messages come with stage 4.
- Flagged records cannot be marked as reviewed yet. They leave the home screen after 7 days.
- The tests have passed in browsers on a computer, not yet by hand on real phones. The plan's test for stage 2, a worker finishing a house in under a minute on their own phone, is still to be done.
