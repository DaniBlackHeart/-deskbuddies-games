-- Admin "Buddy Calendar events" page (design: Debbie | Admin and back-end views, Buddy Calendar events). Mods and Admins.
--   * staff_calendar_list(): the events (from 14 days ago onward, newest limit 200) with their series, who hosts them (Team = official,
--     Member = member-organized), whether a host code is SET (never the code), wrong tries in the last 24 hours (a COUNT, never who),
--     and the Discord sync info. Nothing here reveals a member.
--   * staff_calendar_set_state(actor, series, state, expected, reason): show or hide a series. Member-organized series can't be shown
--     (that is next release). A stale "expected" writes nothing and returns the current state.
--   * staff_calendar_code_view(actor, series, reason): returns the host code to staff. Every look is logged with a reason.
--   * staff_calendar_code_set(actor, series, code, reason): add, replace or clear (null) a code; a new code starts everyone's tries fresh.
--   * staff_calendar_history(series): the log entries for one series.
-- Every change and every code look needs a reason (3 to 200) and is recorded in staff_actions. A code is NEVER written to the log.
-- The check-in rules themselves (window, 5 wrong tries then a 15 minute pause) stay in calendar_checkin and are not changed here.

create or replace function public.staff_calendar_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    -- sync_seconds is read through to_jsonb so this works even on a database where migration 0083 has not added that column (falls back to 30)
    'sync', (select jsonb_build_object('last_synced_at', s.last_synced_at, 'failed', s.last_attempt_failed,
                                       'seconds', coalesce((to_jsonb(s)->>'sync_seconds')::integer, 30))
               from public.calendar_settings s where s.id),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'series_id', s.id, 'title', e.title, 'starts_at', e.starts_at, 'status', e.status,
        'recurring', s.recurring, 'host_name', s.host_name, 'kind', s.kind, 'state', s.state, 'code_set', (s.host_code is not null),
        'tries_24h', (select count(*) from public.event_checkin_attempts a where a.event_id = e.id and a.created_at > now() - interval '24 hours')
      ) order by e.starts_at)
      from (select * from public.calendar_events where starts_at >= now() - interval '14 days' order by starts_at limit 200) e
      join public.event_series s on s.id = e.series_id), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'title', l.title, 'recurring', s.recurring, 'host_name', s.host_name, 'kind', s.kind, 'state', s.state,
        'code_set', (s.host_code is not null), 'events', l.n, 'next_at', l.next_at
      ) order by l.last_at desc)
      from public.event_series s
      join lateral (select (array_agg(e.title order by e.starts_at desc))[1] as title, count(*) as n, max(e.starts_at) as last_at,
                           min(e.starts_at) filter (where e.starts_at >= now()) as next_at
                      from public.calendar_events e where e.series_id = s.id) l on l.n > 0), '[]'::jsonb));
$$;

create or replace function public.staff_calendar_history(p_series uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('history', coalesce((select jsonb_agg(jsonb_build_object(
      'at', a.created_at, 'actor', ap.username, 'action', a.action, 'reason', a.reason, 'details', a.details) order by a.created_at desc)
    from (select * from public.staff_actions where action like 'calendar\_%' and details->>'series_id' = p_series::text
           order by created_at desc limit 40) a
    left join public.profiles ap on ap.id = a.actor), '[]'::jsonb));
$$;

create or replace function public.staff_calendar_set_state(p_actor uuid, p_series uuid, p_state text, p_expected text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  s public.event_series;
  v_title text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_state not in ('shown', 'hidden') then return jsonb_build_object('status', 'bad_input'); end if;
  select * into s from public.event_series where id = p_series for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if s.state is distinct from p_expected then return jsonb_build_object('status', 'conflict', 'current', s.state); end if;
  if s.state = p_state then return jsonb_build_object('status', 'same'); end if;
  if p_state = 'shown' and s.kind <> 'official' then return jsonb_build_object('status', 'member_next_release'); end if;
  select title into v_title from public.calendar_events where series_id = p_series order by starts_at desc limit 1;
  update public.event_series set state = p_state where id = p_series;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, case when p_state = 'hidden' then 'calendar_hide' else 'calendar_show' end, v_reason,
          jsonb_build_object('series_id', p_series, 'title', v_title, 'before', jsonb_build_object('state', s.state), 'after', jsonb_build_object('state', p_state)));
  return jsonb_build_object('status', 'ok');
end;
$$;

create or replace function public.staff_calendar_code_view(p_actor uuid, p_series uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  s public.event_series;
  v_title text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  select * into s from public.event_series where id = p_series;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if s.host_code is null then return jsonb_build_object('status', 'no_code'); end if;
  select title into v_title from public.calendar_events where series_id = p_series order by starts_at desc limit 1;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'calendar_code_view', v_reason, jsonb_build_object('series_id', p_series, 'title', v_title));
  return jsonb_build_object('status', 'ok', 'code', s.host_code);
end;
$$;

create or replace function public.staff_calendar_code_set(p_actor uuid, p_series uuid, p_code text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_code text := nullif(btrim(coalesce(p_code, '')), '');
  s public.event_series;
  v_title text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if v_code is not null and char_length(v_code) not between 3 and 40 then return jsonb_build_object('status', 'bad_input'); end if;
  select * into s from public.event_series where id = p_series for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if s.host_code is not distinct from v_code then return jsonb_build_object('status', 'same'); end if;
  select title into v_title from public.calendar_events where series_id = p_series order by starts_at desc limit 1;
  update public.event_series set host_code = v_code where id = p_series;
  delete from public.event_checkin_attempts where event_id in (select id from public.calendar_events where series_id = p_series);
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, case when v_code is null then 'calendar_code_clear' else 'calendar_code_set' end, v_reason,
          jsonb_build_object('series_id', p_series, 'title', v_title, 'had_code', s.host_code is not null));
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.staff_calendar_list(), public.staff_calendar_history(uuid), public.staff_calendar_set_state(uuid, uuid, text, text, text),
  public.staff_calendar_code_view(uuid, uuid, text), public.staff_calendar_code_set(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.staff_calendar_list(), public.staff_calendar_history(uuid), public.staff_calendar_set_state(uuid, uuid, text, text, text),
  public.staff_calendar_code_view(uuid, uuid, text), public.staff_calendar_code_set(uuid, uuid, text, text) to service_role;
