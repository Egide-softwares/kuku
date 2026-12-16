# Deploying

Nothing is deployed yet, and these steps have not been run. They need a Supabase project, a PowerSync Cloud instance and a static host with HTTPS. Make one set for testing and another for the live farm, and never run `supabase/seed.sql` on either.

## 1. Supabase

1. Create the project in the region closest to Rwanda that Supabase offers.
2. Run this in the SQL editor **before** the migrations, with a long random password kept in a password manager:

   ```sql
   create role powersync_role with replication bypassrls login password '<password>';
   ```

3. Apply the migrations: `supabase link`, then `supabase db push`. They use the Supabase CLI's own history table. Check that the `pg_cron` job `refresh-windows` and the private storage bucket `photos` exist afterwards.
4. Under Authentication: keep email confirmation on, set the minimum password length to 8, set the site URL and the redirect URLs to the app's address, and connect an SMTP provider. The built-in mail service is only meant for trying things out.
5. Turn on daily backups and try one restore before real data goes in.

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
| `VITE_DEBUG_TOOLS` | `false` for the live farm |

The host must send every unknown path to `/index.html`, and must not cache `index.html` or `sw.js` for long, or phones will not receive updates.

## 4. Before real data

Run both acceptance tests from the build plan by hand on two real phones, one of them an iPhone if any worker has one, and write the results in the build plan.

When a release changes both the database and the app, apply the migration first and keep it compatible with the previous app version: phones in the field may upload old records days later.
