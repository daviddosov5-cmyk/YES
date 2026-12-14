-- Secure admin account management for the 6B class portal.
-- Apply this file in the Supabase SQL Editor.

create or replace function public.admin_list_class_members()
returns table (
  user_id uuid,
  display_name text,
  created_at timestamptz,
  post_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce((select public.is_class_admin()), false) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  return query
    select
      u.id,
      coalesce(
        nullif(u.raw_user_meta_data ->> 'class_nickname', ''),
        (
          select nullif(i.author_name, '')
          from public.class_ideas as i
          where i.author_id = u.id
          order by i.created_at desc
          limit 1
        ),
        'Ученик · ' || right(u.id::text, 5)
      ),
      u.created_at,
      (
        select count(*)
        from public.class_ideas as i
        where i.author_id = u.id
      )
    from auth.users as u
    where u.is_anonymous is true
      and not exists (
        select 1
        from public.class_admins as a
        where a.user_id = u.id
      )
    order by u.created_at desc;
end;
$$;

revoke all on function public.admin_list_class_members() from public, anon;
grant execute on function public.admin_list_class_members() to authenticated;

create or replace function public.admin_delete_class_member(target_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((select public.is_class_admin()), false) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if target_user_id is null then
    raise exception 'Account id is required' using errcode = '22023';
  end if;

  if target_user_id = (select auth.uid()) then
    raise exception 'Administrators cannot delete their own account' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.class_admins as a
    where a.user_id = target_user_id
  ) then
    raise exception 'Administrator accounts cannot be deleted here' using errcode = '42501';
  end if;

  delete from auth.users as u
  where u.id = target_user_id
    and u.is_anonymous is true;

  return found;
end;
$$;

revoke all on function public.admin_delete_class_member(uuid) from public, anon;
grant execute on function public.admin_delete_class_member(uuid) to authenticated;
