create table if not exists public.portal_accounts (
  login text primary key check (login = lower(btrim(login)) and char_length(login) between 3 and 32),
  password_salt text not null check (password_salt ~ '^[0-9a-f]{32}$'),
  password_hash text not null check (password_hash ~ '^[0-9a-f]{64}$'),
  recovery_salt text not null check (recovery_salt ~ '^[0-9a-f]{32}$'),
  recovery_hash text not null check (recovery_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.portal_account_devices (
  login text not null references public.portal_accounts(login) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (login, auth_user_id)
);

alter table public.portal_accounts enable row level security;
alter table public.portal_account_devices enable row level security;
revoke all on table public.portal_accounts from public, anon, authenticated;
revoke all on table public.portal_account_devices from public, anon, authenticated;

create table if not exists public.portal_recovery_attempts (
  login text not null,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  blocked_until timestamptz,
  primary key (login, auth_user_id)
);

alter table public.portal_recovery_attempts enable row level security;
revoke all on table public.portal_recovery_attempts from public, anon, authenticated;

create or replace function public.get_portal_auth_salts(target_login text)
returns table(password_salt text, recovery_salt text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select a.password_salt from public.portal_accounts as a where a.login = lower(btrim(coalesce(target_login, '')))), '00000000000000000000000000000000'),
    coalesce((select a.recovery_salt from public.portal_accounts as a where a.login = lower(btrim(coalesce(target_login, '')))), '00000000000000000000000000000000');
$$;

create or replace function public.register_portal_account(
  target_login text,
  target_password_salt text,
  target_password_hash text,
  target_recovery_salt text,
  target_recovery_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_login text := lower(btrim(coalesce(target_login, '')));
  caller_id uuid := (select auth.uid());
  inserted_count integer;
begin
  if caller_id is null then
    raise exception 'Authentication required';
  end if;
  if char_length(normalized_login) not between 3 and 32
     or target_password_salt !~ '^[0-9a-f]{32}$'
     or target_password_hash !~ '^[0-9a-f]{64}$'
     or target_recovery_salt !~ '^[0-9a-f]{32}$'
     or target_recovery_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid account data';
  end if;
  if normalized_login = 'admin' then
    raise exception 'Reserved login';
  end if;

  insert into public.portal_accounts (login, password_salt, password_hash, recovery_salt, recovery_hash)
  values (normalized_login, target_password_salt, target_password_hash, target_recovery_salt, target_recovery_hash)
  on conflict (login) do nothing;
  get diagnostics inserted_count = row_count;
  if inserted_count = 1 then
    insert into public.portal_account_devices (login, auth_user_id)
    values (normalized_login, caller_id)
    on conflict do nothing;
  end if;
  return inserted_count = 1;
end;
$$;

create or replace function public.verify_portal_login(target_login text, target_password_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  normalized_login text := lower(btrim(coalesce(target_login, '')));
begin
  if caller_id is null or target_password_hash !~ '^[0-9a-f]{64}$'
     or not exists (
       select 1 from public.portal_accounts as a
       where a.login = normalized_login and a.password_hash = target_password_hash
     ) then
    return false;
  end if;

  insert into public.portal_account_devices (login, auth_user_id)
  values (normalized_login, caller_id)
  on conflict do nothing;
  return true;
end;
$$;

create or replace function public.cleanup_unlinked_portal_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.portal_accounts as a
  where a.login = old.login
    and not exists (
      select 1 from public.portal_account_devices as d where d.login = old.login
    );
  return old;
end;
$$;

drop trigger if exists cleanup_unlinked_portal_account on public.portal_account_devices;
create trigger cleanup_unlinked_portal_account
after delete on public.portal_account_devices
for each row execute function public.cleanup_unlinked_portal_account();

create or replace function public.reset_portal_password(
  target_login text,
  target_recovery_hash text,
  target_password_salt text,
  target_password_hash text,
  next_recovery_salt text,
  next_recovery_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  changed_count integer;
  failed_count integer;
  current_window timestamptz;
  current_block timestamptz;
begin
  if caller_id is null then
    return false;
  end if;
  if char_length(btrim(coalesce(target_login, ''))) not between 3 and 32
     or target_recovery_hash !~ '^[0-9a-f]{64}$'
     or target_password_salt !~ '^[0-9a-f]{32}$'
     or target_password_hash !~ '^[0-9a-f]{64}$'
     or next_recovery_salt !~ '^[0-9a-f]{32}$'
     or next_recovery_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid recovery data';
  end if;

  if not exists (
    select 1 from public.portal_accounts as a where a.login = lower(btrim(target_login))
  ) then
    return false;
  end if;

  insert into public.portal_recovery_attempts (login, auth_user_id)
  values (lower(btrim(target_login)), caller_id)
  on conflict do nothing;

  select r.window_started_at, r.failed_attempts, r.blocked_until
    into current_window, failed_count, current_block
  from public.portal_recovery_attempts as r
  where r.login = lower(btrim(target_login)) and r.auth_user_id = caller_id
  for update;

  if current_block > now() then
    return false;
  end if;

  update public.portal_accounts as a
  set password_salt = target_password_salt,
      password_hash = target_password_hash,
      recovery_salt = next_recovery_salt,
      recovery_hash = next_recovery_hash,
      updated_at = now()
  where a.login = lower(btrim(target_login))
    and a.recovery_hash = target_recovery_hash;
  get diagnostics changed_count = row_count;
  if changed_count = 1 then
    update public.portal_recovery_attempts as r
    set window_started_at = now(), failed_attempts = 0, blocked_until = null
    where r.login = lower(btrim(target_login)) and r.auth_user_id = caller_id;
    return true;
  end if;

  if current_window < now() - interval '15 minutes' then
    update public.portal_recovery_attempts as r
    set window_started_at = now(), failed_attempts = 1, blocked_until = null
    where r.login = lower(btrim(target_login)) and r.auth_user_id = caller_id;
  else
    update public.portal_recovery_attempts as r
    set failed_attempts = failed_count + 1,
        blocked_until = case when failed_count + 1 >= 8 then now() + interval '15 minutes' else null end
    where r.login = lower(btrim(target_login)) and r.auth_user_id = caller_id;
  end if;

  return false;
end;
$$;

revoke all on function public.get_portal_auth_salts(text) from public, anon;
revoke all on function public.register_portal_account(text, text, text, text, text) from public, anon;
revoke all on function public.verify_portal_login(text, text) from public, anon;
revoke all on function public.reset_portal_password(text, text, text, text, text, text) from public, anon;
revoke all on function public.cleanup_unlinked_portal_account() from public, anon, authenticated;
grant execute on function public.get_portal_auth_salts(text) to authenticated;
grant execute on function public.register_portal_account(text, text, text, text, text) to authenticated;
grant execute on function public.verify_portal_login(text, text) to authenticated;
grant execute on function public.reset_portal_password(text, text, text, text, text, text) to authenticated;
