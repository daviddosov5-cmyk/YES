-- Let any current administrator see the administrator list and grant or revoke
-- administrator rights from the in-app admin panel.

create or replace function public.admin_list_class_admins()
returns table (
  user_id uuid,
  display_name text,
  created_at timestamptz,
  is_current_user boolean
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
        nullif(btrim(u.raw_user_meta_data ->> 'class_nickname'), ''),
        (
          select nullif(btrim(a.login), '')
          from public.portal_account_devices as d
          join public.portal_accounts as a on a.login = d.login
          where d.auth_user_id = u.id
          order by d.created_at desc, a.login asc
          limit 1
        ),
        (
          select nullif(btrim(i.author_name), '')
          from public.class_ideas as i
          where i.author_id = u.id
          order by i.created_at desc
          limit 1
        ),
        'Админ · ' || right(u.id::text, 5)
      ),
      admin.created_at,
      u.id = (select auth.uid())
    from public.class_admins as admin
    join auth.users as u on u.id = admin.user_id
    order by admin.created_at asc;
end;
$$;

revoke all on function public.admin_list_class_admins() from public, anon;
grant execute on function public.admin_list_class_admins() to authenticated;

create or replace function public.admin_set_class_admin(target_user_id uuid, make_admin boolean)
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

  if make_admin is null then
    raise exception 'Action is required' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from auth.users as u
    where u.id = target_user_id
  ) then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if make_admin then
    insert into public.class_admins (user_id)
    values (target_user_id)
    on conflict (user_id) do nothing;
    return true;
  end if;

  if target_user_id = (select auth.uid()) then
    raise exception 'Administrators cannot revoke their own access' using errcode = '42501';
  end if;

  delete from public.class_admins as a
  where a.user_id = target_user_id;

  return true;
end;
$$;

revoke all on function public.admin_set_class_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_class_admin(uuid, boolean) to authenticated;
