-- 0092: player reports for the live games, into the Mod/Admin queue.
--
-- Decided 2 Dec (Debbie_Server_Run_Games_Decisions): with no host, players can REPORT another player instead of
-- the host removing them. Reports appear in the staff queue (same Mods and Admins as Desk Sticky reports and A Note
-- for Debbie). Mods keep the existing tools to remove a player or end a session.
--
-- Choices (change if Rika disagrees):
--  * A report is only accepted from someone who is in that game, about someone who is in that same game
--    (Family Feud: its host counts as being in the game). Checked in the database, never from the browser.
--  * Only recent games: one that is still running, or ended in the last 24 hours.
--  * Reporter names are never shown to staff or to the reported player. Staff see one row per game and
--    reported player, with how many people reported and the reasons and short notes.
--  * Reasons are a short fixed list plus an optional note (200 characters). 5 reports a day per member.
--  * Nothing happens automatically: no removal, no reward change, no message to the reported player.
--    Staff mark a report done with a reason, saved with their name (staff_actions, no note text).

create table public.game_reports (
  id              uuid primary key default gen_random_uuid(),
  game            text not null check (game in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud')),
  session_id      uuid not null,
  reporter        uuid not null references public.profiles (id) on delete cascade,
  reported        uuid not null references public.profiles (id) on delete cascade,
  reason          text not null check (reason in ('cheating', 'abuse', 'spoiling', 'other')),
  note            text check (note is null or char_length(note) <= 200),
  status          text not null default 'new' check (status in ('new', 'read', 'done')),
  created_at      timestamptz not null default now(),
  handled_by      uuid references public.profiles (id) on delete set null,
  handled_at      timestamptz,
  handled_reason  text check (handled_reason is null or char_length(handled_reason) <= 200),
  check (reporter <> reported),
  unique (session_id, reporter, reported)
);
create index game_reports_status_idx on public.game_reports (status, created_at desc);
create index game_reports_reporter_day_idx on public.game_reports (reporter, created_at desc);

alter table public.game_reports enable row level security;
revoke all on public.game_reports from anon, authenticated;
-- No policies: only the service role (the Edge Functions) reads or writes it.

-- Is this member in that game? (a seat in it, or Family Feud's host)
create function public.game_has_member(p_game text, p_session uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_game
    when 'trivia'   then exists (select 1 from public.session_participants where session_id = p_session and user_id = p_user)
    when 'uno'      then exists (select 1 from public.uno_participants      where session_id = p_session and user_id = p_user)
    when 'impostor' then exists (select 1 from public.impostor_participants where session_id = p_session and user_id = p_user)
    when 'wheel'    then exists (select 1 from public.wheel_participants    where session_id = p_session and user_id = p_user)
    when 'rebus'    then exists (select 1 from public.rebus_participants    where session_id = p_session and user_id = p_user)
    when 'feud'     then exists (select 1 from public.feud_participants     where session_id = p_session and user_id = p_user)
                      or exists (select 1 from public.feud_sessions where id = p_session and host_id = p_user)
    else false end;
$$;

-- Running, or ended within the last 24 hours.
create function public.game_session_recent(p_game text, p_session uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_ended timestamptz; v_found boolean := false;
begin
  if p_game = 'trivia' then select ended_at, true into v_ended, v_found from public.trivia_sessions where id = p_session;
  elsif p_game = 'uno' then select ended_at, true into v_ended, v_found from public.uno_sessions where id = p_session;
  elsif p_game = 'impostor' then select ended_at, true into v_ended, v_found from public.impostor_sessions where id = p_session;
  elsif p_game = 'wheel' then select ended_at, true into v_ended, v_found from public.wheel_sessions where id = p_session;
  elsif p_game = 'rebus' then select ended_at, true into v_ended, v_found from public.rebus_sessions where id = p_session;
  elsif p_game = 'feud' then select ended_at, true into v_ended, v_found from public.feud_sessions where id = p_session;
  end if;
  return coalesce(v_found, false) and (v_ended is null or v_ended > now() - interval '24 hours');
end;
$$;

-- The other people in the game the member can report. Empty unless the member is in that game.
create function public.game_report_players(p_user uuid, p_game text, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if p_game not in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud') then return '[]'::jsonb; end if;
  if not public.game_has_member(p_game, p_session, p_user) or not public.game_session_recent(p_game, p_session) then
    return '[]'::jsonb;
  end if;
  v_ids := case p_game
    when 'trivia'   then array(select user_id from public.session_participants where session_id = p_session)
    when 'uno'      then array(select user_id from public.uno_participants where session_id = p_session)
    when 'impostor' then array(select user_id from public.impostor_participants where session_id = p_session)
    when 'wheel'    then array(select user_id from public.wheel_participants where session_id = p_session)
    when 'rebus'    then array(select user_id from public.rebus_participants where session_id = p_session)
    else array(select user_id from public.feud_participants where session_id = p_session
               union select host_id from public.feud_sessions where id = p_session)
  end;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'username', p.username) order by p.username)
                     from public.profiles p where p.id = any (v_ids) and p.id <> p_user), '[]'::jsonb);
end;
$$;

-- Returns ok / own / not_in_game / duplicate / limit / bad_input / too_old
create function public.game_report_submit(p_reporter uuid, p_game text, p_session uuid, p_reported uuid, p_reason text, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_today date := public.community_today();
  v_tz text;
  v_count integer;
begin
  if p_game not in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud')
     or p_reason not in ('cheating', 'abuse', 'spoiling', 'other')
     or (v_note is not null and char_length(v_note) > 200)
     or (p_reason = 'other' and (v_note is null or char_length(v_note) < 3)) then
    return 'bad_input';
  end if;
  if p_reporter = p_reported then return 'own'; end if;
  if not public.game_has_member(p_game, p_session, p_reporter) or not public.game_has_member(p_game, p_session, p_reported) then
    return 'not_in_game';
  end if;
  if not public.game_session_recent(p_game, p_session) then return 'too_old'; end if;

  -- One member at a time, so the daily limit holds under double clicks.
  perform pg_advisory_xact_lock(hashtextextended('game_report:' || p_reporter::text, 0));
  if exists (select 1 from public.game_reports where session_id = p_session and reporter = p_reporter and reported = p_reported) then
    return 'duplicate';
  end if;
  select community_timezone into v_tz from public.earning_settings where id;
  select count(*) into v_count from public.game_reports
   where reporter = p_reporter and (created_at at time zone v_tz)::date = v_today;
  if v_count >= 5 then return 'limit'; end if;

  insert into public.game_reports (game, session_id, reporter, reported, reason, note)
  values (p_game, p_session, p_reporter, p_reported, p_reason, v_note);
  return 'ok';
end;
$$;

-- Staff list: one row per game + reported player + status. Reporter names are never returned.
create function public.staff_game_reports_list(p_status text, p_before timestamptz, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_status text := case when p_status in ('new', 'read', 'done') then p_status else 'new' end;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_rows jsonb;
  v_count integer;
  v_next timestamptz;
begin
  with g as (
    select r.game, r.session_id, r.reported, r.status,
           min(r.created_at) as first_at,
           count(*) as reporters,
           array_agg(distinct r.reason) as reasons,
           coalesce(jsonb_agg(r.note order by r.created_at) filter (where r.note is not null), '[]'::jsonb) as notes,
           (array_agg(r.handled_by) filter (where r.handled_by is not null))[1] as handled_by,
           max(r.handled_at) as handled_at,
           (array_agg(r.handled_reason) filter (where r.handled_reason is not null))[1] as handled_reason
      from public.game_reports r
     where r.status = v_status
     group by r.game, r.session_id, r.reported, r.status
  ), page as (
    select * from g where p_before is null or first_at < p_before order by first_at desc limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'game', page.game, 'session_id', page.session_id, 'reported_id', page.reported,
           'reported_name', rp.username, 'status', page.status, 'first_at', page.first_at,
           'reporters', page.reporters, 'reasons', to_jsonb(page.reasons), 'notes', page.notes,
           'handled_by', hp.username, 'handled_at', page.handled_at, 'handled_reason', page.handled_reason
         ) order by page.first_at desc), '[]'::jsonb), count(*)
    into v_rows, v_count
    from page
    left join public.profiles rp on rp.id = page.reported
    left join public.profiles hp on hp.id = page.handled_by;

  if v_count > v_limit then
    v_rows := (select coalesce(jsonb_agg(x order by (x->>'first_at')::timestamptz desc), '[]'::jsonb)
                 from (select x from jsonb_array_elements(v_rows) with ordinality t(x, n) order by n limit v_limit) k);
    v_next := (v_rows->(v_limit - 1)->>'first_at')::timestamptz;
  end if;

  return jsonb_build_object(
    'rows', v_rows, 'next_before', v_next,
    'counts', jsonb_build_object(
      'new',  (select count(*) from (select 1 from public.game_reports where status = 'new'  group by session_id, reported) a),
      'read', (select count(*) from (select 1 from public.game_reports where status = 'read' group by session_id, reported) b),
      'done', (select count(*) from (select 1 from public.game_reports where status = 'done' group by session_id, reported) c)));
end;
$$;

-- Opening a new report marks it read (once) and logs it.
create function public.staff_game_report_read(p_actor uuid, p_session uuid, p_reported uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_game text; v_changed integer;
begin
  with u as (
    update public.game_reports set status = 'read'
     where session_id = p_session and reported = p_reported and status = 'new'
     returning game
  ) select count(*), min(game) into v_changed, v_game from u;
  if v_changed = 0 then
    return case when exists (select 1 from public.game_reports where session_id = p_session and reported = p_reported) then 'same' else 'gone' end;
  end if;
  insert into public.staff_actions (actor, action, target, details)
  values (p_actor, 'game_report_read', p_reported, jsonb_build_object('game', v_game, 'session_id', p_session));
  return 'ok';
end;
$$;

-- Mark done, or put back to new. A reason is needed.
create function public.staff_game_report_set(p_actor uuid, p_session uuid, p_reported uuid, p_status text, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_game text; v_changed integer;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_status not in ('done', 'new') then return 'bad_input'; end if;
  if not exists (select 1 from public.game_reports where session_id = p_session and reported = p_reported) then return 'gone'; end if;

  if p_status = 'done' then
    with u as (
      update public.game_reports
         set status = 'done', handled_by = p_actor, handled_at = now(), handled_reason = v_reason
       where session_id = p_session and reported = p_reported and status in ('new', 'read')
       returning game
    ) select count(*), min(game) into v_changed, v_game from u;
  else
    with u as (
      update public.game_reports
         set status = 'new', handled_by = null, handled_at = null, handled_reason = null
       where session_id = p_session and reported = p_reported and status = 'done'
       returning game
    ) select count(*), min(game) into v_changed, v_game from u;
  end if;
  if v_changed = 0 then return 'same'; end if;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, case when p_status = 'done' then 'game_report_done' else 'game_report_reopen' end, p_reported, v_reason,
          jsonb_build_object('game', v_game, 'session_id', p_session));
  return 'ok';
end;
$$;

revoke all on function
  public.game_has_member(text, uuid, uuid), public.game_session_recent(text, uuid),
  public.game_report_players(uuid, text, uuid), public.game_report_submit(uuid, text, uuid, uuid, text, text),
  public.staff_game_reports_list(text, timestamptz, integer), public.staff_game_report_read(uuid, uuid, uuid),
  public.staff_game_report_set(uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.game_has_member(text, uuid, uuid), public.game_session_recent(text, uuid),
  public.game_report_players(uuid, text, uuid), public.game_report_submit(uuid, text, uuid, uuid, text, text),
  public.staff_game_reports_list(text, timestamptz, integer), public.staff_game_report_read(uuid, uuid, uuid),
  public.staff_game_report_set(uuid, uuid, uuid, text, text)
  to service_role;
