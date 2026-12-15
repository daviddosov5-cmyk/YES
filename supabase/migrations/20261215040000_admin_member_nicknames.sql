-- Show the portal nickname/login in admin account management when auth metadata
-- has not yet been populated for an older anonymous device account.

create index if not exists portal_account_devices_user_id_idx
  on public.portal_account_devices (auth_user_id, created_at desc);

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
        from public.class_admins as admin
        where admin.user_id = u.id
      )
    order by u.created_at desc;
end;
$$;

revoke all on function public.admin_list_class_members() from public, anon;
grant execute on function public.admin_list_class_members() to authenticated;
