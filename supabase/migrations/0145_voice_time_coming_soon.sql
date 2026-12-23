-- 0145: Voice Time is back as a "Coming soon" card (Dani, 23 Dec 2026).
-- It is shown every week and never counts, so a full week is still the 7 open goals:
-- 4 every-week goals + 3 rotating extras + the placeholder.
-- When voice time is built, set ww_voice_time is_open = true.

update public.weekly_goal_pool set is_live = true, is_open = false where key = 'ww_voice_time';
update public.beyond_settings set weekly_goals_shown = 8 where id;

create or replace function public.ensure_goal_week(p_week date)
returns table (goal_key text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shown integer;
begin
  if p_week is distinct from date_trunc('week', public.community_today()::timestamp)::date then
    raise exception 'ensure_goal_week: only the current week can be picked';
  end if;

  perform pg_advisory_xact_lock(hashtext('goal_week:' || p_week::text));

  if not exists (select 1 from public.weekly_goal_weeks w where w.week_start = p_week) then
    select weekly_goals_shown into v_shown from public.beyond_settings where id;

    -- Before the rework has been applied these columns do not exist, so this body only runs after it.
    insert into public.weekly_goal_weeks (week_start, goal_key, goal_text, target, pays, is_open, grp)
    select p_week, g.key, g.goal_text, g.target, g.pays, g.is_open,
           case when g.is_pinned then 'every' else 'extra' end
      from public.weekly_goal_pool g
     where g.is_live
     order by g.is_pinned desc,
              g.is_open,            -- "Coming soon" goals are always shown
              (select max(w.week_start) from public.weekly_goal_weeks w where w.goal_key = g.key) asc nulls first,
              md5(p_week::text || g.key)
     limit v_shown;
  end if;

  return query select w.goal_key from public.weekly_goal_weeks w where w.week_start = p_week;
end;
$$;

-- Add the card to this week (and any later week already stored).
insert into public.weekly_goal_weeks (week_start, goal_key, goal_text, target, pays, is_open, grp)
select w.week_start, g.key, g.goal_text, g.target, g.pays, false, 'extra'
  from (select distinct week_start from public.weekly_goal_weeks
         where grp is not null
           and week_start >= date_trunc('week', public.community_today()::timestamp)::date) w
  join public.weekly_goal_pool g on g.key = 'ww_voice_time'
on conflict (week_start, goal_key) do nothing;
