\set pgpass `echo "$POSTGRES_PASSWORD"`
ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';

-- PowerSync reads changes with one role and keeps its own sync buckets in a separate database.
CREATE ROLE powersync_role WITH REPLICATION BYPASSRLS LOGIN PASSWORD :'pgpass';
CREATE ROLE powersync_storage WITH LOGIN PASSWORD :'pgpass';
CREATE DATABASE powersync_storage OWNER powersync_storage;
