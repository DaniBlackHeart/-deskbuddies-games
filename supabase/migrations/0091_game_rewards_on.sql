-- 0091: switch on the live-game rewards.
--
-- The two rules were seeded in 0028 but left off ("a rule is switched on only when its feature ships").
-- The server-run games now call grant_reward from their automatic end paths (_shared/gameRewards.ts):
--   game_session_finished: every player who stayed until the game was over
--   game_win_bonus:        the winner(s) of a game played to a result (never on a walkover)
-- Amounts and daily caps are NOT changed here; they stay whatever reward_rules holds today
-- (15 Buddy XP, 0 deskbits, 3 a day / win bonus 10 XP, rescaled deskbits from 0046, 3 a day).
-- No retroactive credit: only games that end after this runs can pay.
--
-- To switch off again without a deploy:  update public.reward_rules set is_active = false
--   where event_type in ('game_session_finished', 'game_win_bonus');

update public.reward_rules
   set is_active = true
 where event_type in ('game_session_finished', 'game_win_bonus');

do $$
begin
  if (select count(*) from public.reward_rules
       where event_type in ('game_session_finished', 'game_win_bonus') and is_active) <> 2 then
    raise exception '0091: expected both game reward rules to exist and be active';
  end if;
end $$;
