-- Broilers: the weight they are sold at, and the weight of the birds that leave the farm sold.

alter table public.breeds
  -- Live weight at which meat birds go to market. Empty reads as 2 kg in the app.
  add column market_weight_g numeric check (market_weight_g between 500 and 6000),
  add constraint only_meat_breeds_go_to_market check (purpose = 'meat' or market_weight_g is null);
grant update (market_weight_g) on public.breeds to authenticated;

alter table public.bird_movements
  -- Birds that left the farm: their total live weight, when it was weighed. Selling by weight needs it.
  add column weight_kg numeric check (weight_kg > 0 and weight_kg < 100000),
  add constraint weight_only_for_removed check (weight_kg is null or type = 'removed');

-- The views list their columns when they are made: they need the new one too.
create or replace view public.bird_movements_effective with (security_invoker = true) as
select m.* from public.bird_movements m
where not exists (select 1 from public.bird_movements c where c.corrects_id = m.id);
