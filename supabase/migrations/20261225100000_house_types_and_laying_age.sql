-- Fattening houses for meat birds, isolation houses for sick birds, and per breed what it is kept for and when it starts laying.

alter table public.houses drop constraint houses_type_check;
alter table public.houses add constraint houses_type_check
  check (type in ('brooding', 'rearing', 'laying', 'fattening', 'isolation'));

alter table public.breeds
  add column purpose text not null default 'eggs' check (purpose in ('eggs', 'meat')),
  -- First eggs, in weeks after hatching. Meat breeds have none, and the app reads an empty one as week 18.
  add column lay_start_week integer check (lay_start_week between 8 and 40),
  add constraint meat_breeds_do_not_lay check (purpose = 'eggs' or lay_start_week is null);

update public.breeds set lay_start_week = 18;

grant update (purpose, lay_start_week) on public.breeds to authenticated;
