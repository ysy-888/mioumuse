-- Persist CG generation and record confirmation and its history together.
alter table public.shoot_list add column if not exists generated_at timestamptz;

create or replace function public.confirm_generated_cg(
  target_style text,
  target_color text,
  expected_generated_at timestamptz,
  completion_id text,
  completion_reason text,
  completion_time timestamptz
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  workspace_owner uuid;
begin
  update public.shoot_list
  set shot_shoot_id = 'cg', shot_at = completion_time
  where style_no = target_style and color = target_color
    and method = 'cg' and shot_shoot_id is null and generated_at = expected_generated_at
  returning user_id into workspace_owner;

  if not found then
    raise exception 'This item is no longer awaiting CG confirmation. Refresh Need to Shoot.';
  end if;

  insert into public.style_completions (id, user_id, style_no, color, method, reason, completed_at)
  values (completion_id, workspace_owner, target_style, target_color, 'cg', completion_reason, completion_time);
end;
$$;

revoke all on function public.confirm_generated_cg(text, text, timestamptz, text, text, timestamptz) from public;
grant execute on function public.confirm_generated_cg(text, text, timestamptz, text, text, timestamptz) to authenticated;
