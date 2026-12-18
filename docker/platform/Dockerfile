# The configuration that docker-compose.yml mounts from the repository, built into the images instead.
# For docker-compose.platform.yml: Dokploy and Coolify do not keep repository files between deployments.
# Keep the versions equal to docker-compose.yml. `pnpm check:platform` compares them.

FROM supabase/postgres:17.6.1.136 AS db
COPY docker/db/roles.sql /docker-entrypoint-initdb.d/init-scripts/99-roles.sql
COPY docker/db/jwt.sql /docker-entrypoint-initdb.d/init-scripts/99-jwt.sql

FROM supabase/postgres:17.6.1.136 AS migrate
COPY supabase/migrations /migrations
COPY docker/db/migrate.sh /migrate.sh

FROM nginx:1.30.9-alpine AS gateway
COPY docker/gateway/nginx.conf /etc/nginx/conf.d/default.conf

FROM journeyapps/powersync-service:1.31.1 AS powersync
COPY docker/powersync/service.yaml /config/service.yaml
COPY powersync/sync-streams.yaml /config/sync-streams.yaml
