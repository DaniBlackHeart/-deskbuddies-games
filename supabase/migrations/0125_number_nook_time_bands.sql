-- 0125_number_nook_time_bands: Number Nook pays by a shorter, tighter set of time bands (Dani, 12 Dec 2026;
-- canvas "Debbie | Party Games (design board)", Brain Breaks > Number Nook; claude/Debbie_Brain_Breaks_Payout_Tiers_Editable_2026-12-12.md).
--
-- Rule: the first band is 2 minutes, then +3 minutes for each later band. Shorter windows give more competition.
--   Before (0081): up to 8:00, 12:00, 16:00, 20:00, over 20:00.
--   Now:           up to 2:00,  5:00,  8:00, 11:00, over 11:00.
--
-- Only the time limits and their labels change. The amounts stay exactly as they are in reward_rules
-- (finished 10 XP / 25 deskbits plus the band bonus = 26/350, 24/320, 22/290, 20/250, 18/230), so nothing here touches
-- grant_reward(), the daily XP ceiling or any reward rule. The functions that pay and that draw the "What it pays" card both
-- read daily_reward_bands, so the app follows this change with no code deploy.
--
-- Word Hunt already pays by 1:30, 2:15, 3:00, 4:00 and the open-ended 5:00 band, which is what the board shows,
-- so it is not touched here.
--
-- The limits are absolute values, so running this twice changes nothing the second time. They are PROVISIONAL. The slowest band
-- stays open-ended (null) on purpose, as in 0081: a correct finish must never fall between bands.
-- To change the rule later, edit the limit_value and label of these five rows (a +2 version would be 120, 240, 360, 480, null).

update public.daily_reward_bands
   set limit_value = v.limit_value,
       label       = v.label
  from (values
    (1,  120, 'Up to 2:00'),
    (2,  300, 'Up to 5:00'),
    (3,  480, 'Up to 8:00'),
    (4,  660, 'Up to 11:00'),
    (5, null, 'Over 11:00')
  ) as v(tier, limit_value, label)
 where daily_reward_bands.game = 'number_nook'
   and daily_reward_bands.kind = 'solved'
   and daily_reward_bands.tier = v.tier;

-- Guard: the five rows must exist and be in order. If 0081 was edited by hand in production this fails loudly instead of
-- leaving a half-changed table.
do $$
declare
  v_n int;
  v_last int;
begin
  select count(*) into v_n from public.daily_reward_bands
   where game = 'number_nook' and kind = 'solved' and tier between 1 and 5;
  if v_n <> 5 then
    raise exception 'Number Nook time bands: expected 5 solved bands, found %', v_n;
  end if;
  select limit_value into v_last from public.daily_reward_bands where game = 'number_nook' and kind = 'solved' and tier = 5;
  if v_last is not null then
    raise exception 'Number Nook time bands: the slowest band must be open-ended';
  end if;
end $$;
