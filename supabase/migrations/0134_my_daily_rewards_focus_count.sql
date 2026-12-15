-- 0134_my_daily_rewards_focus_count: what can still pay today, for the "Today's rewards" strip on Home.
--
-- Read-only. Returns the caller's own counts for today (the community day, Asia/Manila):
--   games  : paid rows in the 'game_session' cap group, and that rule's daily cap (3 today)
--   focus  : Focus Blocks finished and confirmed today, and the focus_block cap (4 today)
--   brain  : how many of the five daily Brain Breaks she has played to the end (same rule as my_brain_break_status())
--   xp_full: the one daily XP limit (earning_settings.daily_xp_ceiling) is used up. grant_reward() then pays no XP
--            and no deskbits, so every card shows as done.
--   enabled: the master earning switch. active: that rule is switched on in reward_rules.
-- Caps, switches and the ceiling come from the config tables, so nothing here is a policy of its own.
-- Own data only (auth.uid()); members only. The browser never says what was earned.

create or replace function public.my_daily_rewards()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, daily
as $$
declare
  v_uid     uuid := auth.uid();
  v_today   date := public.community_day_of(now());
  v_enabled boolean;
  v_ceiling integer;
  v_xp      integer;
  v_games   integer;
  v_focus   integer;
  v_brain   integer;
  v_g_cap integer; v_g_on boolean;
  v_f_cap integer; v_f_on boolean;
  v_b_on  boolean;
begin
  if v_uid is null or not public.is_verified_member() then return null; end if;

  select earning_enabled, daily_xp_ceiling into v_enabled, v_ceiling from public.earning_settings where id;

  select max(daily_cap_count), coalesce(bool_or(is_active), false) into v_g_cap, v_g_on
    from public.reward_rules where cap_group = 'game_session';
  select max(daily_cap_count), coalesce(bool_or(is_active), false) into v_f_cap, v_f_on
    from public.reward_rules where cap_group = 'focus_block';
  select coalesce(bool_or(is_active), false) into v_b_on
    from public.reward_rules
   where cap_group in ('puzzle_finished', 'daily_trivia_finished', 'daily_anagram_finished',
                       'daily_sudoku_finished', 'daily_word_search_finished');

  select count(*) into v_games
    from public.reward_ledger l
   where l.user_id = v_uid and l.community_day = v_today and l.payout = 'paid'
     and l.cap_group = 'game_session';

  -- Focus Blocks count from the blocks themselves (finished and confirmed today), not from paid
  -- ledger rows, so they show even while the Focus Block reward rule is switched off.
  select count(*) into v_focus
    from public.focus_blocks b
   where b.user_id = v_uid and b.community_day = v_today
     and b.status = 'completed' and b.confirmed_at is not null;

  select coalesce(sum(l.xp_delta), 0) into v_xp
    from public.reward_ledger l
    join public.reward_rules r on r.event_type = l.event_type
   where l.user_id = v_uid and l.community_day = v_today and l.payout = 'paid' and not r.ceiling_exempt;

  select count(*) into v_brain from jsonb_each(public.my_brain_break_status()) where value = 'true'::jsonb;

  return jsonb_build_object(
    'enabled', coalesce(v_enabled, false),
    'xp_full', coalesce(v_ceiling, 0) > 0 and v_xp >= v_ceiling,
    'games', jsonb_build_object('used', v_games, 'cap', v_g_cap, 'active', v_g_on),
    'focus', jsonb_build_object('used', v_focus, 'cap', v_f_cap, 'active', v_f_on),
    'brain', jsonb_build_object('used', v_brain, 'cap', 5, 'active', v_b_on)
  );
end;
$$;

revoke all on function public.my_daily_rewards() from public, anon;
grant execute on function public.my_daily_rewards() to authenticated;
