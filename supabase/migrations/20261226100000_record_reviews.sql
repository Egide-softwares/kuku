-- A manager marks a flagged record as checked. The record itself never changes: this is a separate, insert-only row.

create table public.record_reviews (
  id          uuid primary key,
  farm_id     uuid not null references public.farms,
  record_id   uuid not null, -- any field record with review_flags. Ids are unique across tables.
  note        text check (length(note) <= 500),
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (record_id)
);
create index record_reviews_farm on public.record_reviews (farm_id, created_at);

create trigger t00_no_delete before delete on public.record_reviews for each row execute function app.block_delete();
create trigger t00_no_update before update on public.record_reviews for each row execute function app.block_update();
create trigger t10_stamp before insert on public.record_reviews for each row execute function app.stamp();
create trigger t90_audit after insert on public.record_reviews for each row execute function app.audit();

alter table public.record_reviews enable row level security;
revoke all on public.record_reviews from anon, authenticated;
revoke delete, truncate on public.record_reviews from service_role;
grant select, insert on public.record_reviews to authenticated;

create policy read on public.record_reviews for select to authenticated using (app.is_member(farm_id));
create policy add on public.record_reviews for insert to authenticated with check (app.has_perm(farm_id, 'record.correct.any'));

alter publication powersync add table public.record_reviews;
