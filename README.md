# Kuku, the poultry farm app

Stage 1 of the [build plan](docs/stage-1/stage-1-foundation-build-plan.md): an installable web app where people sign in, see only the houses their role allows, open batches and record bird movements with or without internet. Records sync between phones when the connection returns. "Kuku" is a working name.

React, Vite and Tailwind on the phone, PowerSync for the local SQLite database and sync, Supabase (Postgres, Auth, REST) on the server.

## Start it

You need Docker with Compose, Node 22.12 or newer, and pnpm.

```bash
pnpm install
pnpm backend:up   # Postgres, Auth, REST, mail catcher and PowerSync in Docker. Creates .env the first time.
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
| `pnpm test` | Live count, dates, high-death rule |
| `pnpm test:db` | Every role against every table, and every database rule |
| `pnpm test:sync` | What each role's device receives, and both acceptance tests on real sync clients |
| `pnpm test:e2e --trace off` | Both acceptance tests and the main journeys in Chrome, phone size |

The last three need the backend running. They add their own test farms to the local database, because records cannot be deleted. `pnpm backend:reset` clears them. The browser tests reuse an app already running on port 4173, so run `pnpm build` first if you have one open.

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
| Viewer role | sees all houses and records, no phone numbers | RLS and sync streams |

## Where it differs from the design documents

- A transfer is one row with a destination house, so half a transfer cannot arrive.
- `bird_movements.event_at` is added, so a correction counts on the day of the original record.
- All movements of an open batch stay on the phone. Cutting them at 14 days would make the live count wrong.
- People join by invitation: the owner invites an email address, the person signs up with it and accepts.
- A removed person's phone may connect once more, only to report waiting records and then clear itself. A phone that never reconnects keeps its copy, as the plan accepts.
- Phone numbers are not synced. They are read online, by owners and managers.

## Known limits

- The PIN on a shared phone keeps people's records apart. It does not encrypt the data.
- Flagged records cannot be marked as reviewed yet. They leave the home screen after 7 days.
- The acceptance tests have passed in automated browsers, not yet by hand on two real phones.
