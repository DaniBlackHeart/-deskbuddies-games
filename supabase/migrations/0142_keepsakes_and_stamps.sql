-- 0142: Keepsake cards (11 -> 25) and four new Firsts stamps. Delivery 2 of the 13 Dec rework.
--   * Cards for features that do not exist yet are stored as coming_soon: shown, never earned.
--   * Deep Desk is retired: no new steps, shown only to members who already earned one.
--   * New reward rules are inactive. Deskbits are the design values x25 (the 0046 rescale).
-- Needs 0141.

alter table public.keepsake_cards
  add column coming_soon boolean not null default false,
  add column retired     boolean not null default false;

update public.keepsake_cards set retired = true where key = 'keep_focus';

-- Many Detours steps for the 150-prompt pool. Steps already earned stay.
update public.keepsake_steps set threshold = 25  where step_key = 'keep_many_detours_bronze';
update public.keepsake_steps set threshold = 75  where step_key = 'keep_many_detours_silver';
update public.keepsake_steps set threshold = 150 where step_key = 'keep_many_detours_gold';

-- Brain Break Habit was missed by the deskbits rescale (18 Dec addendum, section 4).
update public.reward_rules set deskbits = 500  where event_type = 'keep_brain_break_bronze' and deskbits = 20;
update public.reward_rules set deskbits = 1250 where event_type = 'keep_brain_break_silver' and deskbits = 50;
update public.reward_rules set deskbits = 2000 where event_type = 'keep_brain_break_gold'   and deskbits = 80;

insert into public.keepsake_cards (key, category, name, counts_text, sort, is_live, coming_soon) values
  ('keep_game_nights', 'Brain & Play', 'Game Nights', 'Live games finished', 12, true, false),
  ('keep_game_sampler', 'Brain & Play', 'Game Sampler', 'Different live games played', 13, true, false),
  ('keep_winners', 'Brain & Play', 'Winners'' Circle', 'Live games won', 14, true, false),
  ('keep_party_partners', 'Brain & Play', 'Party Partners', 'Different people you played party games with', 15, true, false),
  ('keep_well_rounded', 'Detours & Wins', 'Well-Rounded Weeks', 'Weeks with 4 kinds of activity', 21, true, true),
  ('keep_goal_variety', 'Detours & Wins', 'Goal Variety', 'Different weekly goals you have finished', 22, true, false),
  ('keep_connecting', 'Detours & Wins', 'Connecting Weeks', 'Weeks you finished a connecting goal', 23, true, true),
  ('keep_side_quests', 'Detours & Wins', 'Side Quest Seeker', 'Side Quests you finished', 24, true, false),
  ('keep_voice_days', 'Common Room', 'Voice Days', 'Different days with time in a voice channel', 30, true, true),
  ('keep_qotd_days', 'Common Room', 'QOTD Days', 'Different days you answered the question of the day', 31, true, false),
  ('keep_share_days', 'Common Room', 'Share Days', 'Different days you posted in the Common Room', 32, true, false),
  ('keep_gatherings', 'Gatherings', 'Gatherings Attended', 'Different events you went to, in person or online', 40, true, true),
  ('keep_buddies', 'Collection', 'Buddy Collection', 'Different Desk Buddies you own', 50, true, false),
  ('keep_desk_finds', 'Collection', 'Desk Finds', 'Different shop items you own', 51, true, false),
  ('keep_wardrobe', 'Collection', 'Wardrobe', 'Different Buddy accessories you own', 52, true, false);

insert into public.keepsake_steps (step_key, card_key, tier, threshold) values
  ('keep_game_nights_bronze', 'keep_game_nights', 'bronze', 10),
  ('keep_game_nights_silver', 'keep_game_nights', 'silver', 30),
  ('keep_game_nights_gold', 'keep_game_nights', 'gold', 100),
  ('keep_game_sampler_bronze', 'keep_game_sampler', 'bronze', 2),
  ('keep_game_sampler_silver', 'keep_game_sampler', 'silver', 4),
  ('keep_game_sampler_gold', 'keep_game_sampler', 'gold', 6),
  ('keep_winners_bronze', 'keep_winners', 'bronze', 5),
  ('keep_winners_silver', 'keep_winners', 'silver', 25),
  ('keep_winners_gold', 'keep_winners', 'gold', 75),
  ('keep_party_partners_bronze', 'keep_party_partners', 'bronze', 5),
  ('keep_party_partners_silver', 'keep_party_partners', 'silver', 15),
  ('keep_party_partners_gold', 'keep_party_partners', 'gold', 40),
  ('keep_well_rounded_bronze', 'keep_well_rounded', 'bronze', 3),
  ('keep_well_rounded_silver', 'keep_well_rounded', 'silver', 10),
  ('keep_well_rounded_gold', 'keep_well_rounded', 'gold', 26),
  ('keep_goal_variety_bronze', 'keep_goal_variety', 'bronze', 3),
  ('keep_goal_variety_silver', 'keep_goal_variety', 'silver', 6),
  ('keep_goal_variety_gold', 'keep_goal_variety', 'gold', 9),
  ('keep_connecting_bronze', 'keep_connecting', 'bronze', 3),
  ('keep_connecting_silver', 'keep_connecting', 'silver', 10),
  ('keep_connecting_gold', 'keep_connecting', 'gold', 26),
  ('keep_side_quests_bronze', 'keep_side_quests', 'bronze', 5),
  ('keep_side_quests_silver', 'keep_side_quests', 'silver', 20),
  ('keep_side_quests_gold', 'keep_side_quests', 'gold', 52),
  ('keep_voice_days_bronze', 'keep_voice_days', 'bronze', 5),
  ('keep_voice_days_silver', 'keep_voice_days', 'silver', 15),
  ('keep_voice_days_gold', 'keep_voice_days', 'gold', 40),
  ('keep_qotd_days_bronze', 'keep_qotd_days', 'bronze', 5),
  ('keep_qotd_days_silver', 'keep_qotd_days', 'silver', 20),
  ('keep_qotd_days_gold', 'keep_qotd_days', 'gold', 60),
  ('keep_share_days_bronze', 'keep_share_days', 'bronze', 10),
  ('keep_share_days_silver', 'keep_share_days', 'silver', 30),
  ('keep_share_days_gold', 'keep_share_days', 'gold', 100),
  ('keep_gatherings_bronze', 'keep_gatherings', 'bronze', 1),
  ('keep_gatherings_silver', 'keep_gatherings', 'silver', 5),
  ('keep_gatherings_gold', 'keep_gatherings', 'gold', 15),
  ('keep_buddies_bronze', 'keep_buddies', 'bronze', 3),
  ('keep_buddies_silver', 'keep_buddies', 'silver', 7),
  ('keep_buddies_gold', 'keep_buddies', 'gold', 15),
  ('keep_desk_finds_bronze', 'keep_desk_finds', 'bronze', 5),
  ('keep_desk_finds_silver', 'keep_desk_finds', 'silver', 15),
  ('keep_desk_finds_gold', 'keep_desk_finds', 'gold', 40),
  ('keep_wardrobe_bronze', 'keep_wardrobe', 'bronze', 3),
  ('keep_wardrobe_silver', 'keep_wardrobe', 'silver', 10),
  ('keep_wardrobe_gold', 'keep_wardrobe', 'gold', 25);

insert into public.reward_rules (event_type, label, xp, deskbits, is_active, ceiling_exempt) values
  ('keep_game_nights_bronze', 'Keepsake: Game Nights, bronze', 40, 625, false, true),
  ('keep_game_nights_silver', 'Keepsake: Game Nights, silver', 70, 1000, false, true),
  ('keep_game_nights_gold', 'Keepsake: Game Nights, gold', 120, 2000, false, true),
  ('keep_game_sampler_bronze', 'Keepsake: Game Sampler, bronze', 15, 250, false, true),
  ('keep_game_sampler_silver', 'Keepsake: Game Sampler, silver', 30, 500, false, true),
  ('keep_game_sampler_gold', 'Keepsake: Game Sampler, gold', 60, 1000, false, true),
  ('keep_winners_bronze', 'Keepsake: Winners'' Circle, bronze', 25, 375, false, true),
  ('keep_winners_silver', 'Keepsake: Winners'' Circle, silver', 65, 1000, false, true),
  ('keep_winners_gold', 'Keepsake: Winners'' Circle, gold', 125, 2000, false, true),
  ('keep_party_partners_bronze', 'Keepsake: Party Partners, bronze', 25, 125, false, true),
  ('keep_party_partners_silver', 'Keepsake: Party Partners, silver', 65, 375, false, true),
  ('keep_party_partners_gold', 'Keepsake: Party Partners, gold', 125, 750, false, true),
  ('keep_well_rounded_bronze', 'Keepsake: Well-Rounded Weeks, bronze', 25, 375, false, true),
  ('keep_well_rounded_silver', 'Keepsake: Well-Rounded Weeks, silver', 65, 1000, false, true),
  ('keep_well_rounded_gold', 'Keepsake: Well-Rounded Weeks, gold', 125, 2000, false, true),
  ('keep_goal_variety_bronze', 'Keepsake: Goal Variety, bronze', 25, 125, false, true),
  ('keep_goal_variety_silver', 'Keepsake: Goal Variety, silver', 65, 375, false, true),
  ('keep_goal_variety_gold', 'Keepsake: Goal Variety, gold', 125, 750, false, true),
  ('keep_connecting_bronze', 'Keepsake: Connecting Weeks, bronze', 25, 125, false, true),
  ('keep_connecting_silver', 'Keepsake: Connecting Weeks, silver', 65, 375, false, true),
  ('keep_connecting_gold', 'Keepsake: Connecting Weeks, gold', 125, 750, false, true),
  ('keep_side_quests_bronze', 'Keepsake: Side Quest Seeker, bronze', 25, 125, false, true),
  ('keep_side_quests_silver', 'Keepsake: Side Quest Seeker, silver', 65, 375, false, true),
  ('keep_side_quests_gold', 'Keepsake: Side Quest Seeker, gold', 125, 750, false, true),
  ('keep_voice_days_bronze', 'Keepsake: Voice Days, bronze', 25, 125, false, true),
  ('keep_voice_days_silver', 'Keepsake: Voice Days, silver', 65, 375, false, true),
  ('keep_voice_days_gold', 'Keepsake: Voice Days, gold', 125, 750, false, true),
  ('keep_qotd_days_bronze', 'Keepsake: QOTD Days, bronze', 25, 125, false, true),
  ('keep_qotd_days_silver', 'Keepsake: QOTD Days, silver', 65, 375, false, true),
  ('keep_qotd_days_gold', 'Keepsake: QOTD Days, gold', 125, 750, false, true),
  ('keep_share_days_bronze', 'Keepsake: Share Days, bronze', 25, 125, false, true),
  ('keep_share_days_silver', 'Keepsake: Share Days, silver', 65, 375, false, true),
  ('keep_share_days_gold', 'Keepsake: Share Days, gold', 125, 750, false, true),
  ('keep_gatherings_bronze', 'Keepsake: Gatherings Attended, bronze', 25, 375, false, true),
  ('keep_gatherings_silver', 'Keepsake: Gatherings Attended, silver', 65, 1000, false, true),
  ('keep_gatherings_gold', 'Keepsake: Gatherings Attended, gold', 125, 2000, false, true),
  ('keep_buddies_bronze', 'Keepsake: Buddy Collection, bronze', 25, 125, false, true),
  ('keep_buddies_silver', 'Keepsake: Buddy Collection, silver', 65, 375, false, true),
  ('keep_buddies_gold', 'Keepsake: Buddy Collection, gold', 125, 750, false, true),
  ('keep_desk_finds_bronze', 'Keepsake: Desk Finds, bronze', 25, 125, false, true),
  ('keep_desk_finds_silver', 'Keepsake: Desk Finds, silver', 65, 375, false, true),
  ('keep_desk_finds_gold', 'Keepsake: Desk Finds, gold', 125, 750, false, true),
  ('keep_wardrobe_bronze', 'Keepsake: Wardrobe, bronze', 25, 125, false, true),
  ('keep_wardrobe_silver', 'Keepsake: Wardrobe, silver', 65, 375, false, true),
  ('keep_wardrobe_gold', 'Keepsake: Wardrobe, gold', 125, 750, false, true);

insert into public.stamp_defs (key, name, earned_line, sort, is_live) values
  ('stamp_first_common_post', 'First Common Room Post', 'Shared a first post in the Common Room', 8, true),
  ('stamp_first_party', 'First Party Game Night', 'Finished a first game with other players', 9, true),
  ('stamp_first_qotd', 'First QOTD', 'Answered a first question of the day', 10, true),
  ('stamp_first_full_week', 'First Full Week', 'Finished a first full week of Weekly Wins', 11, true);

insert into public.reward_rules (event_type, label, xp, deskbits, is_active, ceiling_exempt) values
  ('stamp_first_common_post', 'Stamp: First Common Room Post', 5, 0, false, true),
  ('stamp_first_party', 'Stamp: First Party Game Night', 5, 0, false, true),
  ('stamp_first_qotd', 'Stamp: First QOTD', 5, 0, false, true),
  ('stamp_first_full_week', 'Stamp: First Full Week', 5, 0, false, true);

-- Weeks where every goal needed was finished, and the day it happened.
create function public.beyond_full_weeks(p_user uuid)
returns table (week_start date, done_on date)
language sql
stable
security definer
set search_path = public
as $$
  select c.week_start, least(public.community_day_of(max(c.created_at)), c.week_start + 6)
    from public.weekly_goal_claims c
   where c.user_id = p_user
   group by c.week_start
  having count(*) >= (
    -- Reworked weeks need every open goal; earlier weeks keep the old number.
    select case when bool_or(w.grp is not null)
                then count(*) filter (where w.is_open)
                else (select full_week_goals from public.beyond_settings where id) end
      from public.weekly_goal_weeks w where w.week_start = c.week_start);
$$;
revoke all on function public.beyond_full_weeks(uuid) from public, anon, authenticated;
grant execute on function public.beyond_full_weeks(uuid) to service_role;

create or replace function public.beyond_counters(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with ck as (
    select checkin_date as d from public.daily_checkins where user_id = p_user
  ),
  runs as (
    select d, d - (row_number() over (order by d))::int as grp from ck
  ),
  gaps as (
    select d, lag(d) over (order by d) as prev from ck
  ),
  fb as (
    select community_day as d from public.focus_blocks
     where user_id = p_user and status = 'completed' and community_day is not null
  )
  select jsonb_build_object(
    'keep_streak',       coalesce((select max(c) from (select count(*) as c from runs group by grp) x), 0),
    'keep_seat',         (select count(*) from ck),
    'keep_seasons',      (select count(distinct to_char(d, 'YYYY-MM')) from ck),
    'keep_welcome_back', (select count(*) from gaps where prev is not null and d - prev >= 7),
    'keep_focus',        (select count(*) from fb),
    'keep_long_haul',    (select count(distinct d) from fb),
    'keep_detour',       (select count(*) from public.detour_claims where user_id = p_user),
    'keep_many_detours', (select count(distinct prompt_key) from public.detour_claims where user_id = p_user),
    'keep_wins',         (select count(distinct week_start) from public.weekly_goal_claims where user_id = p_user),
    'keep_full_week',    (select count(*) from public.beyond_full_weeks(p_user)),
    'keep_game_nights',   (select count(*) from public.game_results where user_id = p_user),
    'keep_game_sampler',  (select count(distinct game) from public.game_results where user_id = p_user),
    'keep_winners',       (select count(*) from public.game_results where user_id = p_user and is_winner),
    'keep_party_partners',(select count(distinct other.user_id)
                             from public.game_results mine
                             join public.game_results other
                               on other.session_id = mine.session_id and other.game = mine.game and other.user_id <> mine.user_id
                            where mine.user_id = p_user),
    'keep_goal_variety',  (select count(distinct goal_key) from public.weekly_goal_claims where user_id = p_user),
    'keep_side_quests',   (select count(*) from public.side_quest_done where user_id = p_user),
    'keep_qotd_days',     (select count(*) from public.qotd_answers a
                             join public.profiles p on p.discord_id = a.discord_id where p.id = p_user),
    'keep_share_days',    (select count(*) from public.common_room_post_days where user_id = p_user),
    'keep_buddies',       (select count(*) from public.member_items where user_id = p_user and item_key like 'companion:%'),
    'keep_desk_finds',    (select count(*) from public.member_items where user_id = p_user and item_key like 'find:%'),
    'keep_wardrobe',      (select count(*) from public.member_items m
                             join public.shop_items s on m.item_key = 'find:' || s.key and s.category = 'wardrobe'
                            where m.user_id = p_user),
    'keep_brain_break',  (select count(distinct puzzle_date) from daily.puzzle_attempts
                           where user_id = p_user and status in ('solved', 'unsolved'))
  );
$$;
revoke all on function public.beyond_counters(uuid) from public, anon, authenticated;
grant execute on function public.beyond_counters(uuid) to service_role;

create or replace function public.buddybook_stamp_facts(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'stamp_first_hello',  (select min(checkin_date) from public.daily_checkins where user_id = p_user),
    'stamp_first_block',  (select min(community_day) from public.focus_blocks
                            where user_id = p_user and status = 'completed'),
    'stamp_first_brain_break', (select min(puzzle_date) from daily.puzzle_attempts
                                 where user_id = p_user and status in ('solved', 'unsolved')),
    'stamp_first_detour', (select min(community_day) from public.detour_claims where user_id = p_user),
    'stamp_first_win',    (select public.community_day_of(min(created_at)) from public.weekly_goal_claims where user_id = p_user),
    'stamp_first_common_post', (select min(day) from public.common_room_post_days where user_id = p_user),
    'stamp_first_party',  (select public.community_day_of(min(created_at)) from public.game_results
                            where user_id = p_user and players >= 2),
    'stamp_first_qotd',   (select min(a.community_day) from public.qotd_answers a
                             join public.profiles p on p.discord_id = a.discord_id where p.id = p_user),
    'stamp_first_full_week', (select min(done_on) from public.beyond_full_weeks(p_user)),
    'stamp_made_it_mine', (select public.community_day_of(updated_at) from public.desk_layouts where user_id = p_user)
  );
$$;
revoke all on function public.buddybook_stamp_facts(uuid) from public, anon, authenticated;
grant execute on function public.buddybook_stamp_facts(uuid) to service_role;
