# The built app and nginx in front of every service. Build it from the repository root, see docker-compose.prod.yml.
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
# The store stays between builds, so after a broken download the next try goes on from there.
RUN --mount=type=cache,target=/pnpm pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm --network-concurrency 6 --fetch-retries 5
COPY . .
# Compiled into the app. All of them are public.
ARG VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY VITE_POWERSYNC_URL VITE_VAPID_PUBLIC_KEY VITE_APP_STAGE VITE_DEBUG_TOOLS=false
RUN pnpm exec vite build

FROM nginx:1.30.9-alpine
COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
