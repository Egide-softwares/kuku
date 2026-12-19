# Kuku

Offline-first farm management for egg producers. Workers record deaths, feed, water and egg collections on their phones, with or without internet. Managers follow stock, health plans, treatments and reports across houses and farms.

![Home on a desktop and egg collection on a phone](docs/preview.png)

## Features

- **Daily work:** deaths, feed, water, temperature and egg collections per house, for today or up to 7 days back
- **Stock:** eggs, feed and medicine, with owner approval for large adjustments
- **Health:** vaccination and feeding plans, treatments, and egg holds during withdrawal periods
- **Farm care:** cleaning checklists, litter, manure and visitors
- **Oversight:** alerts with push messages, reports with CSV and PDF export, and a change log
- **Access:** four roles, house-level access for workers, several farms per account, invitation links and two-step login
- **Languages:** Kinyarwanda, English and French

## Stack

| Layer | Technology |
| --- | --- |
| App | React 19, TypeScript, Vite, Tailwind CSS 4, installable PWA |
| Offline data | PowerSync with SQLite in the browser |
| Backend | Supabase services: Postgres 17, Auth, PostgREST, Storage |
| Workers | Node.js containers for push messages and backups |
| Infrastructure | Docker Compose, nginx |
| Tests | Vitest, pgTAP, Playwright |

See [docs/architecture.md](docs/architecture.md) for how the parts work together.

## Quick start

Requirements: Docker with Compose v2, Node.js 22.12 or newer, and pnpm 10.

```bash
pnpm install
pnpm backend:up
pnpm seed
pnpm dev
```

`backend:up` creates `.env` with fresh secrets on the first run, starts the services and applies the migrations. `seed` adds a demo farm. Its accounts are listed at the top of [supabase/seed.sql](supabase/seed.sql). `pnpm seed:years` adds a second farm, Kuku Hills Farm, with two years of daily records and the problems a real farm meets, each with the way it was put right. The story is at the top of [supabase/demo-two-years.sql](supabase/demo-two-years.sql). It takes about a minute.

| Service | Address |
| --- | --- |
| App, development server | http://localhost:5173 |
| App, production build (`pnpm build && pnpm preview`) | http://localhost:4173 |
| API gateway | http://localhost:54321 |
| Postgres | `localhost:54322`, password in `.env` |
| Mail catcher for confirmations and resets | http://localhost:54324 |
| PowerSync | http://localhost:54325 |

The service worker exists only in the production build, so test offline reloads on port 4173.

## Configuration

Settings live in `.env`, which is never committed. [.env.example](.env.example) documents each one. The ones you are most likely to change:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ALLOW_NEW_FARMS` | `false` | `true` lets anybody create an account and a farm. `false` limits sign-up to invited people |
| `FARM_OWNERS` | empty | Comma-separated emails that may sign up and create a farm while new farms are closed |
| `VITE_APP_STAGE` | empty | `test` shows a banner on every page saying that nothing here is real |
| `VITE_DEBUG_TOOLS` | `true` | Shows the local database inspector under Sync |

Run `pnpm backend:up` after changing a sign-up setting. Existing farm owners can always add another farm. `VITE_` variables are compiled into the app and are public.

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build` | Type check and production build |
| `pnpm backend:up` / `backend:down` | Start or stop the services. Data is kept |
| `pnpm backend:logs` | Follow the service logs |
| `pnpm backend:reset` | **Deletes all local data**, then starts again with the demo farm |
| `pnpm backup` | Write a backup to `backups/` now |
| `pnpm lint` / `pnpm typecheck` | Static checks |
| `pnpm check:platform` | Compares the Dokploy and Coolify Compose file with the server setup. Needs Docker |

## Testing

| Command | Scope | Needs the backend |
| --- | --- | --- |
| `pnpm test` | Farm rules, calculations and translation completeness | No |
| `pnpm test:db` | Access rules, triggers and sign-up policy, with pgTAP | Yes |
| `pnpm test:sync` | What each role's device receives, and offline convergence | Yes |
| `pnpm test:e2e` | User journeys in Chrome at phone size | Yes |
| `pnpm backup:test` | Backup and restore into a second, temporary backend | Yes, with the demo farm |

- The browser tests reuse an app that is already running on port 4173. Run `pnpm build` first if one is open.
- Sync and browser tests leave their farms in the local database, because records cannot be deleted. When tests slow down, `pnpm backend:reset` clears them.
- `pnpm test:e2e:show` records every test and opens a step-by-step replay.

### On an Android phone

Offline storage needs HTTPS or `localhost`, so forward the ports over USB. Enable USB debugging, then run:

```bash
pnpm build && pnpm preview
```

```bash
for p in 4173 54321 54325; do adb reverse tcp:$p tcp:$p; done
```

Open http://localhost:4173 on the phone. An iPhone needs a deployed site with HTTPS.

## Project structure

```text
src/
  features/     One file per screen
  components/   Shared interface parts
  data/         Local schema, queries, writes and upload queue
  domain/       Farm rules and calculations, without interface code
  i18n/         Translations: en, fr, rw
supabase/       Migrations, demo data and database tests
powersync/      Sync streams: which rows reach which device
push/           Push message sender
backup/         Nightly backup and restore
docker/         nginx, Postgres and PowerSync configuration
e2e/, tests/    Browser, sync and unit tests
docs/           Documentation
```

## Development rules

- **Migrations are append-only.** Never edit one that has been applied. Add a new file to `supabase/migrations`.
- **Three Compose setups share one service list.** After changing `docker-compose.yml`, `docker-compose.prod.yml` or `docker-compose.platform.yml`, run `pnpm check:platform`.
- **Access is defined twice.** A change to who sees what goes into both the RLS policies and `powersync/sync-streams.yaml`. `pnpm test:sync` compares them.
- **Field records are never updated or deleted.** A correction is a new row that points to the old one.
- **Check permissions, not roles.** Use `farm.can('batch.open')` in the app and `app.has_perm()` in SQL.
- **Translate every text** in all three locale files. `pnpm test` fails when one is missing.
- **Filter lists that grow** with `useListFilter`, and add an index for their order in `src/data/schema.ts`.

## Documentation

| Document | Content |
| --- | --- |
| [Deployment](docs/deployment.md) | Running Kuku on your own server: setup, updates, backups, restore, troubleshooting |
| [Deployment with Dokploy or Coolify](docs/deployment-platforms.md) | The same on a server managed by one of these platforms |
| [Architecture](docs/architecture.md) | Components, sync, security model and design decisions |
| [Farm rules](docs/farm-rules.md) | Thresholds and calculations, where to change them, and known limits |
| [Database and access rules](docs/database-and-access-rules.md) | The original database design |
| [Training](docs/training.md) | Instructions for each role |
| [Data protection](docs/data-protection.md) | What to check before storing real personal data |

## Status

All planned stages are built and tested locally. The production setup has been tried on a development machine, not yet on a public server. Tests on real phones, and push delivery to them, are still to be done.
