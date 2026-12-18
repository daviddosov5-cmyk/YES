-- One super administrator account: only it can grant or revoke administrator
-- rights from the app. Other administrators keep moderation access but do not
-- manage administrators.

alter table public.class_admins
  add column if not exists is_super_admin boolean not null default false;

-- Backfill: keep the earliest (or already marked) administrator as the single
-- super administrator.
with ranked as (
  select
    user_id,
    row_number() over (
      order by is_super_admin desc, created_at asc, user_id asc
    ) = 1 as should_be_super
  from public.class_admins
)
update public.class_admins as a
set is_super_admin = r.should_be_super
from ranked as r
where a.user_id = r.user_id
  and a.is_super_admin is distinct from r.should_be_super;

create unique index if not exists class_admins_single_super_admin
  on public.class_admins (is_super_admin)
  where is_super_admin;

-- The first administrator added to an empty table becomes the super
-- administrator; later administrators never get super rights automatically.
create or replace function public.class_admins_set_default_super()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.is_super_admin := not exists (
    select 1 from public.class_admins where is_super_admin
  );
  return new;
end;
$$;

revoke all on function public.class_admins_set_default_super() from public, anon, authenticated;

drop trigger if exists class_admins_set_default_super on public.class_admins;
create trigger class_admins_set_default_super
before insert on public.class_admins
for each row execute function public.class_admins_set_default_super();

-- If the super administrator row is removed directly in SQL, promote the
-- earliest remaining administrator so the class is not left without one.
create or replace function public.class_admins_keep_super()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_super_admin then
    update public.class_admins
    set is_super_admin = true
    where user_id = (
      select user_id
      from public.class_admins
      order by created_at asc, user_id asc
      limit 1
    );
  end if;
  return old;
end;
$$;

revoke all on function public.class_admins_keep_super() from public, anon, authenticated;

drop trigger if exists class_admins_keep_super on public.class_admins;
create trigger class_admins_keep_super
after delete on public.class_admins
for each row execute function public.class_admins_keep_super();

create or replace function public.is_class_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.class_admins
    where user_id = (select auth.uid())
      and is_super_admin
  );
$$;

revoke all on function public.is_class_super_admin() from public, anon;
grant execute on function public.is_class_super_admin() to authenticated;

drop function if exists public.admin_list_class_admins();

create function public.admin_list_class_admins()
returns table (
  user_id uuid,
  display_name text,
  created_at timestamptz,
  is_current_user boolean,
  is_super_admin boolean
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
      u.id = (select auth.uid()),
      admin.is_super_admin
    from public.class_admins as admin
    join auth.users as u on u.id = admin.user_id
    order by admin.is_super_admin desc, admin.created_at asc;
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
  if not coalesce((select public.is_class_super_admin()), false) then
    raise exception 'Super administrator access required' using errcode = '42501';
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

  if exists (
    select 1
    from public.class_admins as a
    where a.user_id = target_user_id
      and a.is_super_admin
  ) then
    raise exception 'Super administrator cannot be revoked' using errcode = '42501';
  end if;

  delete from public.class_admins as a
  where a.user_id = target_user_id
    and not a.is_super_admin;

  return true;
end;
$$;

revoke all on function public.admin_set_class_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_class_admin(uuid, boolean) to authenticated;
