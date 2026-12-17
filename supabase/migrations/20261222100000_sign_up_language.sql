-- A new person starts in the language they used on the sign-up page.
create or replace function app.create_profile() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_language text := new.raw_user_meta_data ->> 'language';
begin
  insert into public.profiles (id, full_name, language)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1), 'New user'),
    case when v_language in ('rw', 'en', 'fr') then v_language else 'en' end)
  on conflict (id) do nothing;
  return new;
end $$;
