-- Soft deletion removes only the selected color from unfinished work.
create or replace function public.remove_deleted_style_from_plans()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  member jsonb := jsonb_build_object('styleNo', new.style_no, 'color', new.color);
begin
  delete from public.shoot_list
    where user_id = new.user_id and style_no = new.style_no and color = new.color
      and coalesce(shot_shoot_id, '') = '';

  update public.photoshoots p set styles = (
    select coalesce(jsonb_agg(
      case when jsonb_typeof(entry->'photocardOptions') = 'array' then
        jsonb_set(entry, '{photocardOptions}', (
          select coalesce(jsonb_agg(opt order by pos), '[]'::jsonb)
          from jsonb_array_elements(entry->'photocardOptions') with ordinality as options(opt,pos)
          where not (opt @> member)
        ))
      else entry end order by idx), '[]'::jsonb)
    from jsonb_array_elements(p.styles) with ordinality as members(entry,idx)
    where not (entry @> member)
  )
  where p.user_id = new.user_id and p.status = 'planned'
    and (p.styles @> jsonb_build_array(member) or
         p.styles @> jsonb_build_array(jsonb_build_object('photocardOptions', jsonb_build_array(member))));
  return new;
end;
$$;

drop trigger if exists style_removed_from_plans on public.styles;
create trigger style_removed_from_plans after update of deleted_at on public.styles
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.remove_deleted_style_from_plans();
