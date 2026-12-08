create table if not exists public.n41_magento_ats (
  user_id uuid primary key default public.current_workspace(),
  ats_at timestamptz not null,
  targets jsonb not null default '[]'::jsonb,
  salable jsonb not null default '{}'::jsonb,
  checked_at timestamptz,
  orders_at timestamptz
);

alter table public.n41_magento_ats enable row level security;
drop policy if exists "Team Magento ATS snapshot" on public.n41_magento_ats;
create policy "Team Magento ATS snapshot" on public.n41_magento_ats for all to authenticated
  using (user_id = public.current_workspace()) with check (user_id = public.current_workspace());
grant select, insert, update on public.n41_magento_ats to authenticated;

create or replace function public.save_n41_magento_salable(p_ats_at timestamptz, p_values jsonb, p_orders_at timestamptz)
returns void language sql security invoker set search_path = '' as $$
  update public.n41_magento_ats
  set salable = salable || p_values,
      checked_at = case when p_values <> '{}'::jsonb then now() else checked_at end,
      orders_at = greatest(orders_at, p_orders_at)
  where user_id = public.current_workspace() and ats_at = p_ats_at;
$$;
revoke all on function public.save_n41_magento_salable(timestamptz, jsonb, timestamptz) from public;
grant execute on function public.save_n41_magento_salable(timestamptz, jsonb, timestamptz) to authenticated;
notify pgrst, 'reload schema';
