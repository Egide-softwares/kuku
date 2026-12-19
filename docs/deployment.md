# Deployment

How to run Kuku on your own Linux server with Docker Compose. One server holds everything: app, API, database, sync, push messages and backups.

On a server managed by Dokploy or Coolify, follow [deployment-platforms.md](deployment-platforms.md) instead.

- [Overview](#overview)
- [Requirements](#requirements)
- [Install](#install)
- [Go-live checklist](#go-live-checklist)
- [Configuration](#configuration)
- [Update](#update)
- [Backups](#backups)
- [Restore](#restore)
- [Monitoring](#monitoring)
- [Troubleshooting](#troubleshooting)
- [A second site for testing](#a-second-site-for-testing)

## Overview

```text
Internet ── 443 ── nginx on the host (TLS) ── 127.0.0.1:8080 ── web
                                                                 ├── /                      app files
                                                                 ├── /auth /rest /storage   gateway → Supabase services
                                                                 └── /powersync             sync
```

`docker-compose.yml` defines the services. `docker-compose.prod.yml` adds the app and replaces the development addresses and mail server. The production `.env` names both in `COMPOSE_FILE`, so run plain `docker compose` commands from the project folder.

All published ports listen on `127.0.0.1`. Keep it that way: ports that Docker publishes on public addresses [bypass `ufw`](https://docs.docker.com/engine/install/ubuntu/#firewall-limitations).

## Requirements

| What | Recommendation |
| --- | --- |
| Server | 64-bit Linux, 2 CPU cores, 4 GB memory, 40 GB encrypted disk. An estimate for a few farms: the idle services use under 1 GB, the image build needs the rest |
| Software | [Docker Engine](https://docs.docker.com/engine/install/) with Compose v2, nginx, Certbot, Git |
| Domain | A DNS record that points to the server, such as `farm.example.com` |
| Email | An SMTP account. Sign-up and password resets depend on it |
| Firewall | Inbound 22, 80 and 443 only |

Node.js and pnpm are not needed on the server. The commands below are for Ubuntu and a user in the `docker` group.

## Install

### 1. Get the code

```bash
git clone https://github.com/Egide-softwares/kuku.git
```

```bash
cd kuku
```

### 2. Create the configuration

This writes `.env` with new secrets for your address. It refuses to overwrite an existing file.

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/app" -w /app node:24-alpine node scripts/setup-env.mjs --production https://farm.example.com
```

Open `.env` and fill in:

| Variable | Value |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Your mail provider's settings. Put a password with special characters in single quotes |
| `SMTP_FROM` | The sender's address, which the provider must allow |
| `FARM_OWNERS` | The email of the first farm owner |

Store a copy of `.env` in a password manager. Backups do not contain it.

### 3. Prepare the backup folder

The backup service runs as user 1000 and must be able to write to `backups/`.

```bash
sudo chown 1000:1000 backups
```

### 4. Start

```bash
docker compose up -d --build
```

The first build downloads the dependencies. If a download breaks off, run the command again and it continues. Then check the result:

```bash
docker compose ps -a
```

```bash
docker compose logs migrate
```

Every service should be `Up`, and `migrate` should be `Exited (0)`. Its log ends with the active sign-up setting.

### 5. Add HTTPS

Copy the site configuration and replace `farm.example.com` in it with your domain:

```bash
sudo cp docker/web/host.conf.example /etc/nginx/sites-available/kuku
```

```bash
sudo ln -s /etc/nginx/sites-available/kuku /etc/nginx/sites-enabled/kuku
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Then [install Certbot](https://certbot.eff.org/instructions) and request the certificate. Certbot adds it to the site and sets up renewal.

```bash
sudo certbot --nginx -d farm.example.com
```

```bash
sudo certbot renew --dry-run
```

HTTPS is required. Without it browsers allow neither offline storage nor push messages.

### 6. Create the first farm

1. Open the site and create an account with the address in `FARM_OWNERS`.
2. Open the link in the confirmation email.
3. Create the farm, then invite the team under **People**.

## Go-live checklist

- [ ] `https://farm.example.com/auth/v1/health` answers
- [ ] The confirmation email arrives and is not marked as spam
- [ ] Two-step login is on for the owner, with a spare phone
- [ ] The app opens without internet on one Android phone and one iPhone
- [ ] "Send a test" under Settings reaches both phones. On an iPhone, add the app to the home screen first
- [ ] A backup has been made, copied off the server and restored once
- [ ] An uptime monitor watches the health address
- [ ] [Data protection](data-protection.md) has been reviewed
- [ ] The farm and its vet have confirmed the [farm rules](farm-rules.md)

Do not run `supabase/seed.sql` on a live site. It creates demo accounts with a published password.

## Configuration

After a change, apply it with `docker compose up -d --build`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SITE_URL` | set at install | Public address, without a slash at the end |
| `WEB_PORT` | `8080` | Local port for the host's nginx |
| `ALLOW_NEW_FARMS` | `false` | `true` opens sign-up and farm creation to everybody |
| `FARM_OWNERS` | empty | Comma-separated emails that may create a farm while new farms are closed |
| `SMTP_*` | empty | Mail server and sender |
| `BACKUP_AT`, `BACKUP_TIME_ZONE` | `02:00`, `Africa/Kigali` | Time of the nightly backup |
| `BACKUP_KEEP` | `14` | Days of backups to keep |
| `VITE_APP_STAGE` | empty | `test` shows a banner on every page |

Do not change the generated secrets on a running site:

- `POSTGRES_PASSWORD` is stored in the database when it is first created. Changing it only in `.env` locks the services out.
- `JWT_SECRET`, `ANON_KEY` and `SERVICE_ROLE_KEY` belong together. A new set signs everybody out.
- `VAPID_PRIVATE_KEY` and `VITE_VAPID_PUBLIC_KEY` are a pair. With a new pair, everybody has to turn push messages on again.

## Update

Read the changes first, and try them on a [test site](#a-second-site-for-testing) when they include a migration.

```bash
docker compose run --rm backup node backup.ts --now
```

```bash
git pull --ff-only
```

```bash
docker compose up -d --build
```

```bash
docker compose restart gateway powersync
```

```bash
docker compose logs migrate --tail 5
```

The restart loads changes to the mounted nginx and sync configuration. Expect a short interruption. Phones keep recording and send their records afterwards, and people are offered the new app version when they next open it.

**Rolling back.** Migrations only go forward. If a release has no migration, check out the previous commit and run `docker compose up -d --build` again. If it has one, prefer a fix in a new release. Going back further means a [restore](#restore), which loses everything recorded since the backup.

Keep migrations compatible with the previous app version: phones that were offline may still upload old records days later.

**Changes to what phones receive.** When `powersync/sync-streams.yaml` changes, PowerSync copies the database again in the background, and phones switch over when the copy is complete. On a large database this takes minutes, during which the old rules keep serving. The copy is written to the same Postgres server, so the replication slot holds back WAL meanwhile, up to `max_slot_wal_keep_size` (4 GB, set in `docker-compose.yml`). Keep that much disk free. If the copy falls further behind, PowerSync stops with `PSYNC_S1146 ... was invalidated`. To recover, drop the lost slots and restart PowerSync, which starts the copy again:

```bash
docker compose exec db psql -U postgres -c "select pg_drop_replication_slot(slot_name) from pg_replication_slots where wal_status = 'lost'"
```

```bash
docker compose restart powersync
```

## Backups

The `backup` service saves records, accounts and photos to `backups/` every night and keeps one per day for 14 days. The owner gets an alert after two days without a successful backup, and the last one is shown under **Sync**.

Make one now:

```bash
docker compose run --rm backup node backup.ts --now
```

| Included | Not included |
| --- | --- |
| All farm records and the change log | `.env` |
| Accounts with password hashes and second steps | Open sessions, so everybody signs in again after a restore |
| Photos | Server and nginx configuration |

Copy the folder to another machine every day, for example from a cron job on that machine:

```bash
rsync -a server.example.com:kuku/backups/ /srv/kuku-backups/
```

Backup files are owned by user 1000 and readable only by it, so connect as that user. They are not encrypted: keep them on an encrypted disk with limited access.

## Restore

A restore needs an empty database at the same migration version as the backup. The tool refuses anything else and never writes over existing records.

1. Follow [Install](#install) on the new server up to step 3, with the saved `.env` in place of a new one. Use the app version that made the backup: `version` in its `manifest.json` is the last migration it knew.
2. Copy the backup folder, including `photos/`, to `backups/`.
3. Start the services with `docker compose up -d --build`.
4. Restore the newest backup, or name one in place of `latest`:

   ```bash
   docker compose run --rm backup node restore.ts latest
   ```

5. Sign in and compare a recent report. Then finish the HTTPS step, point the domain to the new server, and update.

To restore on the same server, the old database has to go first. **This deletes all current records and photos**, so copy `backups/` elsewhere before you run it:

```bash
docker compose down -v
```

Continue with step 3. In the development setup, `pnpm backup:test` rehearses the whole procedure beside the normal backend.

## Monitoring

| Signal | Where |
| --- | --- |
| Site and API are up | Uptime monitor on `/auth/v1/health` |
| Sync is up | Uptime monitor on `/powersync/probes/liveness` |
| Service state | `docker compose ps` |
| Logs | `docker compose logs -f --tail 100 <service>`. Each service keeps at most 50 MB |
| Disk space | `df -h` and `docker system df` |
| Failed backups, records stuck on a phone | Alerts in the app |
| Errors on phones | **Sync**, "Problems in the app", for managers |

## Troubleshooting

| Problem | Check |
| --- | --- |
| `required variable ... is missing` | Fill in that variable in `.env` |
| `502 Bad Gateway` | `docker compose ps`, then the logs of `web`. `WEB_PORT` must match `proxy_pass` in the nginx site |
| Migration failed | `docker compose logs migrate`. The failed migration was rolled back. Services that depend on it do not start |
| No emails | `docker compose logs auth`. Check the SMTP settings and that the provider allows `SMTP_FROM` |
| "This email address has no open invitation" | Invite the address, or add it to `FARM_OWNERS` and run `docker compose up -d` |
| App stays on "Working offline" | `docker compose logs powersync`, and `/powersync/probes/liveness` in a browser. For `PSYNC_S1146`, see [Update](#update) |
| Sign-in answers `429` | Too many attempts from one address. Wait a few minutes |
| Backup fails with a permission error | Repeat [step 3](#3-prepare-the-backup-folder) of the installation |
| Lost second step, no spare phone | Verify who is asking, then delete that person's rows in `auth.mfa_factors`. Open SQL with `docker compose exec db psql -U postgres`. They set up two-step login again |

## A second site for testing

Run the test site from its own folder with its own domain, and preferably on its own server. In its `.env`, set:

| Variable | Value |
| --- | --- |
| `COMPOSE_PROJECT_NAME` | `kuku-test` |
| `VITE_APP_STAGE` | `test` |
| `WEB_PORT`, `API_PORT`, `DB_PORT`, `MAIL_PORT`, `POWERSYNC_PORT` | Different from the live site when both share a server |

Set these before the first start, and never copy live records to the test site: they contain personal data.
