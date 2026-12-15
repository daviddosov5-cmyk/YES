-- Explicitly remove a member's card score before deleting their anonymous account.
-- This keeps the leaderboard clean even if the score table's foreign key was
-- created without ON DELETE CASCADE in an earlier database setup.

create or replace function public.admin_delete_class_member(target_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted_accounts integer;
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
    select 1 from public.class_admins as a where a.user_id = target_user_id
  ) then
    raise exception 'Administrator accounts cannot be deleted here' using errcode = '42501';
  end if;

  delete from public.class_card_scores as score
  where score.user_id = target_user_id;

  delete from auth.users as account
  where account.id = target_user_id
    and account.is_anonymous is true;
  get diagnostics deleted_accounts = row_count;

  return deleted_accounts = 1;
end;
$$;

revoke all on function public.admin_delete_class_member(uuid) from public, anon;
grant execute on function public.admin_delete_class_member(uuid) to authenticated;

-- Also clean any stale score rows left by an earlier account-removal flow.
delete from public.class_card_scores as score
where not exists (
  select 1 from auth.users as account where account.id = score.user_id
);
