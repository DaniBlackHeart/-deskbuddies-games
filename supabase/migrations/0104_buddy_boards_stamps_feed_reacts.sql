-- 0104: unlock three Buddy Boards: Stamps collected, Shared in the feed, Reacts given.
-- Read-only boards computed live, same rules as every board: members only, hidden members left out (everyone
-- below moves up), only a name, avatar, numbers, a rank and a "you" flag leave the database. Nothing is paid.
--
-- Rules used (PROVISIONAL, from the Buddy Boards decisions doc; change here, no deploy):
--   * Stamps collected: stamps in the passport, never resets (the period switch does not change it).
--   * Shared in the feed: DAYS with at least one Common Room post, not posts. The design rule is that sharing counts
--     days, never post volume, so spamming cannot climb the board. A day is counted once, however many posts.
--     A post staff hides stops counting for that day unless another visible post that day remains; unhiding restores it.
--   * Reacts given: posts you reacted to in the Common Room, once per post (taking a reaction back and giving it again
--     does not count twice), reactions on your own posts do not count, and each day counts at most react_daily_cap.
--     The cap is common_room_settings.react_daily_cap (provisional 20).
--   Both feed boards keep their own small logs, because the Common Room deletes posts and reactions at 14 days.
-- The logs hold a member, a day and (for reacts) a post id. Never post text. Service role only.

alter table public.common_room_settings
  add column react_daily_cap integer not null default 20 check (react_daily_cap between 1 and 500);

-- 1. Days a member shared -------------------------------------------------------------------------------------
create table public.common_room_post_days (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day     date not null,
  primary key (user_id, day)
);
alter table public.common_room_post_days enable row level security;
revoke all on public.common_room_post_days from anon, authenticated;

insert into public.common_room_post_days (user_id, day)
select distinct p.user_id, public.community_day_of(p.created_at)
  from public.common_room_posts p where p.status = 'visible'
on conflict do nothing;

create function public.common_room_log_post_day() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.common_room_post_days (user_id, day)
  values (new.user_id, public.community_day_of(new.created_at)) on conflict do nothing;
  return new;
end;
$$;
create trigger common_room_log_post_day after insert on public.common_room_posts
  for each row execute function public.common_room_log_post_day();

-- 2. Posts a member reacted to (first reaction only) ------------------------------------------------------------------
create table public.common_room_react_log (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null,                       -- no foreign key: the post is deleted at the purge, the count stays
  day     date not null,
  primary key (user_id, post_id)
);
create index common_room_react_log_day on public.common_room_react_log (day);
alter table public.common_room_react_log enable row level security;
revoke all on public.common_room_react_log from anon, authenticated;

insert into public.common_room_react_log (user_id, post_id, day)
select r.user_id, r.post_id, min(public.community_day_of(r.created_at))
  from public.common_room_reactions r
  join public.common_room_posts p on p.id = r.post_id and p.user_id <> r.user_id
 group by r.user_id, r.post_id
on conflict do nothing;

create function public.common_room_log_react() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_author uuid;
begin
  select user_id into v_author from public.common_room_posts where id = new.post_id;
  if v_author is not null and v_author <> new.user_id then
    insert into public.common_room_react_log (user_id, post_id, day)
    values (new.user_id, new.post_id, public.community_day_of(new.created_at)) on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger common_room_log_react after insert on public.common_room_reactions
  for each row execute function public.common_room_log_react();

-- 3. Hiding a post takes its day back if nothing else visible was posted that day --------------------------------------
create or replace function public.common_room_moderate(p_actor uuid, p_post uuid, p_action text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.common_room_posts;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_day date;
begin
  if p_action not in ('hide', 'unhide') then return jsonb_build_object('status', 'bad_action'); end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;

  select * into p from public.common_room_posts where id = p_post for update;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if (p_action = 'hide' and p.status = 'hidden') or (p_action = 'unhide' and p.status = 'visible') then
    return jsonb_build_object('status', 'same');
  end if;
  v_day := public.community_day_of(p.created_at);

  if p_action = 'hide' then
    update public.common_room_posts
       set status = 'hidden', hidden_by = p_actor, hidden_at = now(), hidden_reason = v_reason
     where id = p_post;
    delete from public.common_room_post_days d
     where d.user_id = p.user_id and d.day = v_day
       and not exists (select 1 from public.common_room_posts x
                        where x.user_id = p.user_id and x.status = 'visible' and public.community_day_of(x.created_at) = v_day);
  else
    update public.common_room_posts
       set status = 'visible', hidden_by = null, hidden_at = null, hidden_reason = null
     where id = p_post;
    insert into public.common_room_post_days (user_id, day) values (p.user_id, v_day) on conflict do nothing;
  end if;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'common_room_' || p_action, p.user_id, v_reason,
          jsonb_build_object('post_id', p_post, 'kind', p.kind, 'on_discord', p.discord_status = 'sent'));
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.common_room_moderate(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.common_room_moderate(uuid, uuid, text, text) to service_role;

-- 4. The three boards, behind the same door as every other board -----------------------------------------------------------
create or replace function public.buddy_board_values_for(p_board text, p_start date, p_end date, p_all boolean)
returns table (user_id uuid, k1 numeric, k2 numeric, v bigint, v2 bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_s date := case when p_all then date '2000-01-01' else p_start end;
  v_e date := case when p_all then date '2100-01-01' else p_end end;
begin
  if p_board = 'stamps' then
    -- never resets: the period switch does not apply
    return query select m.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from member_stamps m group by m.user_id;
  elsif p_board = 'feed_days' then
    return query select d.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from common_room_post_days d where d.day >= v_s and d.day < v_e group by d.user_id;
  elsif p_board = 'reacts_given' then
    return query
      with per_day as (
        select l.user_id as uid, l.day, count(*) as c
          from common_room_react_log l where l.day >= v_s and l.day < v_e group by l.user_id, l.day
      )
      select pd.uid, -sum(least(pd.c, cap.n))::numeric, 0::numeric, sum(least(pd.c, cap.n))::bigint, null::bigint
        from per_day pd, (select react_daily_cap as n from common_room_settings where id) cap
       group by pd.uid;
  elsif not p_all then
    return query select * from public.buddy_board_values(p_board, p_start, p_end);
  elsif p_board = 'streaks' then
    raise exception 'no all-time view';
  elsif p_board in ('five_tiles', 'minute_quiz', 'letter_shuffle', 'number_nook', 'word_hunt') then
    return query select * from public.buddy_board_values_all(p_board);
  else
    return query select * from public.buddy_board_values(p_board, date '2000-01-01', date '2100-01-01');
  end if;
end;
$$;
revoke all on function public.buddy_board_values_for(text, date, date, boolean) from public, anon, authenticated;

-- "Your places" now includes the three new boards.
create or replace function public.buddy_boards_overview(p_user_id uuid, p_period text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this date := date_trunc('month', public.community_today()::timestamp)::date;
  v_start date;
  v_end date;
  v_all boolean := p_period = 'all';
  v_hidden boolean;
  v_places jsonb := '[]'::jsonb;
  v_b text;
  v_rank bigint;
  v_stats jsonb;
begin
  if p_period not in ('this', 'last', 'all') then raise exception 'bad period'; end if;
  if p_period = 'this' then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  elsif p_period = 'last' then v_start := (v_this - interval '1 month')::date; v_end := v_this;
  else v_start := date '2000-01-01'; v_end := date '2100-01-01'; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  if not v_hidden then
    foreach v_b in array array['five_tiles','minute_quiz','letter_shuffle','number_nook','word_hunt',
                               'focus_days','streaks','quests','stamps','stickies_left','events_joined','buddies',
                               'feed_days','reacts_given',
                               'game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus','games_played'] loop
      continue when v_all and v_b = 'streaks';
      select r.rnk into v_rank from (
        select b.user_id, rank() over (order by b.k1, b.k2) as rnk
          from public.buddy_board_values_for(v_b, v_start, v_end, v_all) b
          join profiles p on p.id = b.user_id and p.is_member
          left join member_settings s on s.user_id = b.user_id
         where coalesce(s.show_on_boards, true)
      ) r where r.user_id = p_user_id;
      if v_rank is not null then
        v_places := v_places || jsonb_build_array(jsonb_build_object('board', v_b, 'rank', v_rank));
      end if;
    end loop;
  end if;

  v_stats := jsonb_build_object(
    'focus_blocks', (select count(*) from focus_blocks f where f.status = 'completed' and f.community_day >= v_start and f.community_day < v_end),
    'check_ins',    (select count(*) from daily_checkins c where c.checkin_date >= v_start and c.checkin_date < v_end),
    'quests',       (select count(*) from side_quest_done q where q.done_on >= v_start and q.done_on < v_end),
    'stickies',     (select count(*) from desk_stickies s where public.community_day_of(s.created_at) >= v_start and public.community_day_of(s.created_at) < v_end),
    'events',       (select count(*) from event_checkins e where public.community_day_of(e.created_at) >= v_start and public.community_day_of(e.created_at) < v_end),
    'games',        (select count(*) from public.buddy_board_game_events(null, v_start, v_end) g where g.event_type = 'game_session_finished')
  );

  return jsonb_build_object('month_start', case when v_all then null else v_start end, 'hidden', v_hidden, 'places', v_places, 'stats', v_stats);
end;
$$;
revoke all on function public.buddy_boards_overview(uuid, text) from public, anon, authenticated;
