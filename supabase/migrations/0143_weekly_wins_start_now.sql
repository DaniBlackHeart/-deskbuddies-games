-- 0143: Start the reworked Weekly Wins in the week of 21 Dec 2026 instead of 28 Dec (Dani, 23 Dec).
--
-- One-time. Does nothing outside that week, or if the week already has the new goals.
-- Stored goals are updated in place, never deleted, so goals members already finished stay finished.
-- Changes no reward rule. Needs 0141.

do $$
declare
  v_week date := date '2026-12-21';
begin
  if date_trunc('week', public.community_today()::timestamp)::date <> v_week then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('goal_week:' || v_week::text));
  if exists (select 1 from public.weekly_goal_weeks where week_start = v_week and grp is not null) then
    return;
  end if;

  -- The four every-week goals, plus this week's four extras as on the design canvas.
  insert into public.weekly_goal_weeks (week_start, goal_key, goal_text, target, pays, is_open, grp)
  select v_week, g.key, g.goal_text, g.target, g.pays, g.is_open,
         case when g.is_pinned then 'every' else 'extra' end
    from public.weekly_goal_pool g
   where g.is_live
     and (g.is_pinned or g.key in ('ww_brain_break', 'ww_voice_time', 'ww_party_games', 'ww_qotd'))
  on conflict (week_start, goal_key) do update
    set goal_text = excluded.goal_text,
        target    = excluded.target,
        pays      = excluded.pays,
        is_open   = excluded.is_open,
        grp       = excluded.grp;
end $$;
