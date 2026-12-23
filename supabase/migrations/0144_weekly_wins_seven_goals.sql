-- 0144: Seven Weekly Wins goals until voice time is built (Dani, 23 Dec 2026).
-- 4 every-week goals + 3 rotating extras. Voice Time leaves the list instead of showing "Coming soon".
-- To bring it back once built: set ww_voice_time is_live and is_open, and weekly_goals_shown = 8.

update public.weekly_goal_pool set is_live = false where key = 'ww_voice_time';
update public.beyond_settings set weekly_goals_shown = 7 where id;

-- Remove it from this week and any later week already stored. It was never open, so nobody can
-- have finished it; the claim check is only a safeguard.
delete from public.weekly_goal_weeks w
 where w.goal_key = 'ww_voice_time'
   and w.week_start >= date '2026-12-21'
   and not exists (select 1 from public.weekly_goal_claims c
                    where c.week_start = w.week_start and c.goal_key = w.goal_key);
