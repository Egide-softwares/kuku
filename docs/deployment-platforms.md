# Deployment with Dokploy or Coolify

How to run Kuku on a server managed by [Dokploy](https://dokploy.com) or [Coolify](https://coolify.io). The platform clones the repository, builds the images, provides HTTPS and redeploys on every push.

For a plain server with nginx, follow [deployment.md](deployment.md) instead. The services, settings and backups are the same: this page covers what differs.

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Generate the variables](#generate-the-variables)
- [Connect GitHub](#connect-github)
- [Dokploy](#dokploy)
- [Coolify](#coolify)
- [First farm and checks](#first-farm-and-checks)
- [Update](#update)
- [Backups](#backups)
- [Restore](#restore)
- [Troubleshooting](#troubleshooting)

## How it works

The platform deploys [docker-compose.platform.yml](../docker-compose.platform.yml), a single Compose file made for this:

- **One public service.** The platform's proxy (Traefik or Caddy) ends TLS and sends the domain to `web` on port 80. `web` serves the app and passes `/auth`, `/rest`, `/storage` and `/powersync` on to the other services. No service publishes a port.
- **No repository files at run time.** Nginx, PowerSync and database configuration and the migrations are built into the images by [docker/platform/Dockerfile](../docker/platform/Dockerfile). Dokploy empties the cloned folder on every deployment, so files mounted from it would be missing.
- **Named volumes** for the database, photos and backups. They outlive redeployments.
- **Migrations run on every deployment.** The one-shot `migrate` service applies new ones and the sign-up settings, then exits. `rest` and `powersync` start only after it succeeds.

## Requirements

| What | Recommendation |
| --- | --- |
| Server | 4 GB memory or more, 2 CPU cores, 40 GB encrypted disk. Kuku uses under 1 GB when idle. The platform itself and the image builds need the rest |
| Platform | A current Dokploy or Coolify on that server |
| Domain | A DNS record that points to the server, such as `farm.example.com` |
| Email | An SMTP account. Sign-up and password resets depend on it |
| Repository | Access for the platform to this repository: a GitHub App, a deploy key or a public URL |

## Generate the variables

Run this on your own computer, in a clone of the repository, with the public address of the app. It prints the variables with fresh secrets and writes nothing.

```bash
node scripts/setup-env.mjs --platform https://farm.example.com
```

Without Node.js, use Docker:

```bash
docker run --rm -v "$PWD:/app:ro" -w /app node:24-alpine node scripts/setup-env.mjs --platform https://farm.example.com
```

Fill in the empty values:

| Variable | Value |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Your mail provider's settings |
| `SMTP_FROM` | The sender's address, which the provider must allow |
| `FARM_OWNERS` | The email of the first farm owner |

Store the complete list in a password manager. A backup cannot be restored without the same secrets, and the platform is the only other copy. The other variables are described in [deployment.md](deployment.md#configuration). `SITE_URL` must be exactly the address people open, with `https://` and without a slash at the end.

## Connect GitHub

With the platform's GitHub integration, it lists the repository and its branches, clones private repositories and deploys when a branch changes. Both platforms do this with a GitHub App that you create from the platform and install on your account or organization.

**Dokploy**

1. Under **Settings**, **Git**, add a **GitHub** provider and choose **Create GitHub App**. Give it a unique name.
2. GitHub asks where to install it. Choose **Only select repositories** and select this repository.
3. Back in Dokploy, the provider is listed. Choose it as the source in step 2 of [Dokploy](#dokploy).

**Coolify**

1. Under **Sources**, add a **GitHub App**, or create it while adding the resource. Use the address under which GitHub can reach Coolify as its webhook base, without a path.
2. Install the app with **Only select repositories** and select this repository.
3. Add the resource as **Private Repository (with GitHub App)** in step 1 of [Coolify](#coolify). For a public repository the app is optional, but without it nothing deploys on a push.

**For both**

- **Deploy the live site from its own branch.** Create a branch such as `production`, point the platform at it, and merge `main` into it when a release is ready. A push to `main` then deploys nothing by accident.
- **Automatic deployment** deploys every push to that branch, migrations included. Make a backup before you merge, see [Update](#update).
- **Turn off preview deployments** for pull requests. Coolify turns them on by default. Each preview would build a second Kuku with the live secrets and mail server, without the live domain, and run the pull request's code on your server.
- **A test site** is a second service on the `main` branch with its own variables, domain and `VITE_APP_STAGE=test`. Generate separate secrets for it.

## Dokploy

1. **Create the service.** In a project, create a **Compose** service of type Docker Compose.
2. **Source.** Choose the GitHub provider from [Connect GitHub](#connect-github), or another Git source, then this repository and the branch to deploy. Set **Compose Path** to `./docker-compose.platform.yml`.
3. **Environment.** Paste the variables from the previous step and save. Dokploy writes them to a `.env` file next to the Compose file, where Compose reads them.
4. **Isolated deployment.** Turn on **Isolated Deployment** in the service's advanced settings. Kuku's services have common names such as `db` and `gateway`, and without isolation they can collide with another app's services on the shared Dokploy network.
5. **Domain.** Under **Domains**, add `farm.example.com` for the service `web`, container port `80`, path `/`. Turn on HTTPS with Let's Encrypt.
6. **Deploy.** The first build takes several minutes. If a download breaks off, deploy again.

Then go to [First farm and checks](#first-farm-and-checks).

## Coolify

1. **Create the resource.** Add a new resource from your Git repository, preferably through the GitHub App from [Connect GitHub](#connect-github), and choose this repository and the branch to deploy.
2. **Build pack.** Choose **Docker Compose**. Set **Base Directory** to `/` and **Docker Compose Location** to `/docker-compose.platform.yml`.
3. **Environment variables.** Coolify lists the variables it found in the Compose file. Paste the generated ones, for example in the bulk editor. Coolify refuses to deploy while a required one is empty.
4. **Domain.** Coolify shows a domain field for each service. Enter `https://farm.example.com` for `web` only and leave the others empty. `web` listens on port 80, so no port suffix is needed.
5. **Deploy.** The first build takes several minutes. If a download breaks off, deploy again.

Coolify may show the resource as degraded or partly exited. The `migrate` service exits after its work on purpose. Check the other services' state in the resource's logs.

## First farm and checks

1. Open `https://farm.example.com/auth/v1/health`. It answers with the Auth version.
2. Open the site and create an account with the address in `FARM_OWNERS`.
3. Open the link in the confirmation email, create the farm, and invite the team under **People**.
4. Work through the [go-live checklist](deployment.md#go-live-checklist).

Point an uptime monitor at `/auth/v1/health` and `/powersync/probes/liveness`.

## Update

Every deployment builds the images from the branch and applies new migrations. Changes to nginx, sync or database configuration are part of the images, so a redeploy is all an update needs.

1. Make a backup, see [Backups](#backups).
2. Merge into the branch the platform deploys, then deploy. With automatic deployment, the merge deploys by itself.
3. Read the log of `migrate`: it lists the migrations it applied.

Automatic deployment applies migrations without that backup. Keep it off for the live site, or make sure the nightly backup is recent and copied off the server. Phones keep recording during the restart and send their records afterwards.

Migrations only go forward. To undo a release, deploy a fix, or restore a backup as described below.

## Backups

The `backup` service saves records, accounts and photos to the `backups` volume every night at `BACKUP_AT` and keeps `BACKUP_KEEP` days. What it includes is listed in [deployment.md](deployment.md#backups).

The commands below run on the server over SSH. The platform's own terminal for the `backup` container works too: run the part after `docker exec -i "$KUKU"` there.

List the `backup` containers on the server and note the name of Kuku's. The platform names it after the service, such as `kuku-backup-1` or `backup-<id>`.

```bash
docker ps --filter label=com.docker.compose.service=backup --format '{{.Names}}  {{.Image}}'
```

```bash
KUKU=kuku-backup-1
```

Make a backup now:

```bash
docker exec -i "$KUKU" node backup.ts --now
```

Copy all backups to the current folder, then move them off the server:

```bash
docker cp "$KUKU":/backups/. ./kuku-backups/
```

Copies leave the server only through you. Do it daily, for example with a cron job on another machine that runs the copy over SSH and then `rsync`. **Dokploy** can also send the `backups` volume to S3-compatible storage with its volume backups. Coolify's scheduled backups cover only the databases it manages itself, not this volume.

Backups are not encrypted. Keep the copies on an encrypted disk with limited access.

## Restore

The restore needs an empty database at the same migration version as the backup.

1. Deploy Kuku from the commit that made the backup, with the saved variables. `version` in the backup's `manifest.json` is the last migration it knew. A fresh deployment on a new server, or a new service in the platform, is empty.
2. Copy the backup folder, including `photos/`, into the container and give it to the user that reads it:

   ```bash
   docker cp ./kuku-backups/. "$KUKU":/backups/
   ```

   ```bash
   docker exec -u root "$KUKU" chown -R node:node /backups
   ```

3. Restore the newest backup, or name one in place of `latest`:

   ```bash
   docker exec -i "$KUKU" node restore.ts latest
   ```

4. Sign in and compare a recent report. Then deploy the current version to update.

A fresh deployment does not make a backup of its empty database, so `latest` is still the backup you copied.

To restore into the existing service instead, its volumes have to be deleted first, which **deletes all current records and photos**. Copy the backups off the server before you do that.

## Troubleshooting

| Problem | Check |
| --- | --- |
| The repository or branch is not listed | Install the GitHub App on this repository, or add it under the app's repository access on GitHub |
| A push does not deploy | Turn on automatic deployment for the service. Coolify needs to be reachable from GitHub for its webhook |
| Deployment stops with `required variable ... is missing` | Set that variable in the platform |
| The build stops while downloading | Deploy again. Downloads continue where they stopped |
| `404` or `502` on the domain | The domain must point to the service `web` and port `80`. Check that `web` is running and healthy |
| Errors that name `db` or `gateway` in an unexpected way (Dokploy) | Turn on Isolated Deployment and deploy again |
| Migration failed | Read the log of `migrate`. The failed migration was rolled back. `rest` and `powersync` do not start until it succeeds |
| Email links open the wrong address | `SITE_URL` must equal the domain, with `https://`. Change it and deploy again: the app is built with it |
| App stays on "Working offline" | Open `/powersync/probes/liveness` and read the log of `powersync` |
| Sign-in answers `429` | Too many attempts from one address. Wait a few minutes |

For everything else, see [troubleshooting in deployment.md](deployment.md#troubleshooting). Use the platform's log view or `docker logs` in place of `docker compose logs`.
