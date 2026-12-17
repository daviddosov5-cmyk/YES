-- Card score can never drop below zero.
-- Wrong answers still count as mistakes, but when the score is already low
-- the penalty is reduced so the total stays non-negative.

update public.class_card_scores set points = 0 where points < 0;
update public.class_card_account_scores set points = 0 where points < 0;
update public.class_card_attempts set points_after = 0 where points_after < 0;

alter table public.class_card_scores drop constraint if exists class_card_scores_points_check;
alter table public.class_card_scores
  add constraint class_card_scores_points_check check (points between 0 and 100000);

alter table public.class_card_account_scores drop constraint if exists class_card_account_scores_points_check;
alter table public.class_card_account_scores
  add constraint class_card_account_scores_points_check check (points between 0 and 100000);

alter table public.class_card_attempts drop constraint if exists class_card_attempts_points_delta_check;
alter table public.class_card_attempts
  add constraint class_card_attempts_points_delta_check check (points_delta between -2 and 1);

alter table public.class_card_attempts drop constraint if exists class_card_attempts_points_after_check;
alter table public.class_card_attempts
  add constraint class_card_attempts_points_after_check check (points_after between 0 and 100000);

create or replace function public.get_class_card_points()
returns integer
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  caller_login text;
  current_points integer;
begin
  select d.login into caller_login
  from public.portal_account_devices as d
  where d.auth_user_id = caller_id
  order by d.created_at desc, d.login
  limit 1;

  if caller_login is not null then
    select s.points into current_points
    from public.class_card_account_scores as s
    where s.account_login = caller_login;
  else
    select s.points into current_points
    from public.class_card_scores as s
    where s.user_id = caller_id;
  end if;

  return greatest(0, coalesce(current_points, 0));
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
  raw_delta integer;
  applied_delta integer;
  previous_total integer := 0;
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

  raw_delta := case when target_choice_index = question_row.answer_index then 1 else -2 end;

  insert into public.class_card_attempts (user_id, account_login, question_id, selected_option, was_correct, points_delta, points_after)
  values (caller_id, caller_login, question_row.id, target_choice_index,
    target_choice_index = question_row.answer_index, raw_delta, 0)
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
      greatest(0, coalesce(updated_total, 0)), true, question_row.explanation;
    return;
  end if;

  if caller_login is not null then
    select s.points into previous_total
    from public.class_card_account_scores as s
    where s.account_login = caller_login
    for update;
    previous_total := greatest(0, coalesce(previous_total, 0));

    insert into public.class_card_account_scores (account_login, nickname, points, updated_at)
    values (caller_login, clean_nickname, greatest(0, least(100000, raw_delta)), now())
    on conflict (account_login) do update set
      nickname = excluded.nickname,
      points = least(100000, greatest(0, public.class_card_account_scores.points + raw_delta)),
      updated_at = now()
    returning points into updated_total;
  else
    select s.points into previous_total
    from public.class_card_scores as s
    where s.user_id = caller_id
    for update;
    previous_total := greatest(0, coalesce(previous_total, 0));

    insert into public.class_card_scores (user_id, nickname, points, updated_at)
    values (caller_id, clean_nickname, greatest(0, least(100000, raw_delta)), now())
    on conflict (user_id) do update set
      nickname = excluded.nickname,
      points = least(100000, greatest(0, public.class_card_scores.points + raw_delta)),
      updated_at = now()
    returning points into updated_total;
  end if;

  applied_delta := updated_total - previous_total;
  update public.class_card_attempts as a
    set points_delta = applied_delta, points_after = updated_total
    where a.user_id = caller_id and a.question_id = question_row.id;
  return query select question_row.answer_index, target_choice_index, applied_delta,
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
      greatest(0, a.points) as points,
      a.account_login = (select c.account_login from caller as c) as is_current_user
    from public.class_card_account_scores as a
    union all
    select
      'device:' || s.user_id::text as score_key,
      s.nickname as display_name,
      greatest(0, s.points) as points,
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
