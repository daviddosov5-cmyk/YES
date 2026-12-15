create table if not exists public.class_card_account_scores (
  account_login text primary key references public.portal_accounts(login) on delete cascade,
  nickname text not null,
  points integer not null default 0 check (points between -10000 and 100000),
  updated_at timestamptz not null default now()
);

alter table public.class_card_account_scores enable row level security;
revoke all on table public.class_card_account_scores from public, anon, authenticated;

-- Combine scores already earned on linked devices into one account score.
with current_device_logins as (
  select distinct on (d.auth_user_id) d.auth_user_id, d.login
  from public.portal_account_devices as d
  order by d.auth_user_id, d.created_at desc, d.login
), account_totals as (
  select
    d.login as account_login,
    (array_agg(s.nickname order by s.updated_at desc, s.user_id))[1] as nickname,
    greatest(-10000, least(100000, sum(s.points)))::integer as points,
    max(s.updated_at) as updated_at
  from current_device_logins as d
  join public.class_card_scores as s on s.user_id = d.auth_user_id
  group by d.login
)
insert into public.class_card_account_scores (account_login, nickname, points, updated_at)
select account_login, nickname, points, updated_at
from account_totals
on conflict (account_login) do nothing;

-- Record the most recently verified login as the active account on this device.
create or replace function public.verify_portal_login(target_login text, target_password_hash text)
returns boolean
language plpgsql security definer set search_path = ''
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
  on conflict (login, auth_user_id) do update set created_at = now();
  return true;
end;
$$;

revoke all on function public.verify_portal_login(text, text) from public, anon;
grant execute on function public.verify_portal_login(text, text) to authenticated;

create or replace function public.get_class_card_points()
returns integer
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  caller_login text;
begin
  select d.login into caller_login
  from public.portal_account_devices as d
  where d.auth_user_id = caller_id
  order by d.created_at desc, d.login
  limit 1;

  if caller_login is not null then
    return coalesce((select s.points from public.class_card_account_scores as s where s.account_login = caller_login), 0);
  end if;

  return coalesce((select s.points from public.class_card_scores as s where s.user_id = caller_id), 0);
end;
$$;

create or replace function public.submit_class_card_answer(
  target_question_id text, target_choice_index smallint, target_nickname text
)
returns table(
  correct_option_index smallint, selected_option_index smallint, points_delta integer,
  total_points integer, already_answered boolean, answer_explanation text
)
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  caller_login text;
  question_row public.class_card_questions%rowtype;
  clean_nickname text;
  answer_delta integer;
  updated_total integer;
  attempt_count integer;
begin
  if caller_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if target_question_id is null or target_choice_index is null or target_choice_index not between 0 and 2 then
    raise exception 'Invalid answer' using errcode = '22023';
  end if;

  select q.* into question_row from public.class_card_questions as q where q.id = target_question_id;
  if not found then raise exception 'Question not found' using errcode = '22023'; end if;

  select d.login into caller_login
  from public.portal_account_devices as d
  where d.auth_user_id = caller_id
  order by d.created_at desc, d.login
  limit 1;

  clean_nickname := left(regexp_replace(btrim(coalesce(target_nickname, '')), '\s+', ' ', 'g'), 32);
  if clean_nickname = '' then clean_nickname := 'Ученик'; end if;

  insert into public.class_card_attempts (user_id, account_login, question_id, selected_option, was_correct, points_delta, points_after)
  values (caller_id, caller_login, question_row.id, target_choice_index,
    target_choice_index = question_row.answer_index,
    case when target_choice_index = question_row.answer_index then 1 else -2 end, 0)
  on conflict do nothing;
  get diagnostics attempt_count = row_count;

  if attempt_count = 0 then
    if caller_login is not null then
      select coalesce(s.points, 0) into updated_total
      from public.class_card_account_scores as s where s.account_login = caller_login;
    else
      select coalesce(s.points, 0) into updated_total
      from public.class_card_scores as s where s.user_id = caller_id;
    end if;
    return query select question_row.answer_index, target_choice_index, 0,
      coalesce(updated_total, 0), true, question_row.explanation;
    return;
  end if;

  answer_delta := case when target_choice_index = question_row.answer_index then 1 else -2 end;
  if caller_login is not null then
    insert into public.class_card_account_scores (account_login, nickname, points, updated_at)
    values (caller_login, clean_nickname, answer_delta, now())
    on conflict (account_login) do update set
      nickname = excluded.nickname,
      points = greatest(-10000, least(100000, public.class_card_account_scores.points + answer_delta)),
      updated_at = now()
    returning points into updated_total;
  else
    insert into public.class_card_scores (user_id, nickname, points, updated_at)
    values (caller_id, clean_nickname, answer_delta, now())
    on conflict (user_id) do update set
      nickname = excluded.nickname,
      points = greatest(-10000, least(100000, public.class_card_scores.points + answer_delta)),
      updated_at = now()
    returning points into updated_total;
  end if;

  update public.class_card_attempts as a set points_after = updated_total
  where a.user_id = caller_id and a.question_id = question_row.id;
  return query select question_row.answer_index, target_choice_index, answer_delta,
    updated_total, false, question_row.explanation;
end;
$$;

create or replace function public.get_class_card_leaderboard()
returns table(rank_position bigint, display_name text, points integer, is_current_user boolean)
language sql stable security definer set search_path = ''
as $$
  with caller as (
    select d.login as account_login
    from public.portal_account_devices as d
    where d.auth_user_id = (select auth.uid())
    order by d.created_at desc, d.login
    limit 1
  ), all_scores as (
    select
      a.account_login as score_key,
      a.nickname as display_name,
      a.points,
      a.account_login = (select c.account_login from caller as c) as is_current_user
    from public.class_card_account_scores as a
    union all
    select
      'device:' || s.user_id::text as score_key,
      s.nickname as display_name,
      s.points,
      s.user_id = (select auth.uid()) as is_current_user
    from public.class_card_scores as s
    where not exists (
      select 1 from public.portal_account_devices as d where d.auth_user_id = s.user_id
    )
  ), ranked as (
    select
      row_number() over (order by a.points desc, a.display_name asc, a.score_key asc) as position,
      a.display_name,
      a.points,
      a.is_current_user
    from all_scores as a
  )
  select r.position, r.display_name, r.points, r.is_current_user
  from ranked as r
  where r.position <= 10 or r.is_current_user
  order by r.position;
$$;

revoke all on function public.get_class_card_points() from public, anon;
revoke all on function public.submit_class_card_answer(text, smallint, text) from public, anon;
revoke all on function public.get_class_card_leaderboard() from public, anon;
grant execute on function public.get_class_card_points() to authenticated;
grant execute on function public.submit_class_card_answer(text, smallint, text) to authenticated;
grant execute on function public.get_class_card_leaderboard() to authenticated;
