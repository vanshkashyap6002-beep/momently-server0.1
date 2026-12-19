-- Apply once in Supabase before enabling owner-managed aliases.
begin;
alter table public.chermo_v2_orders
  add column if not exists share_alias text
  check (length(share_alias) between 1 and 52 and share_alias ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
create unique index if not exists chermo_v2_share_alias
  on public.chermo_v2_orders (mode, share_alias) where share_alias is not null;
grant update (share_alias) on public.chermo_v2_orders to service_role;
notify pgrst, 'reload schema';
commit;
