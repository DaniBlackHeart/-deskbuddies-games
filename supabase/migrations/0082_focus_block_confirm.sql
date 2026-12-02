-- Debbie: Focus Block, the 26 Nov 2026 timer decisions (Desk Time canvas).
-- Run via: supabase db push  (or paste into the Supabase SQL editor)
--
-- What changes
--   * A block whose timer ran out no longer pays at once. It waits as
--     'awaiting_confirm' for up to 1 hour for the member to tap "I'm still here".
--     Confirmed -> 'completed' (pays once, same grant_reward source key as before).
--     Not confirmed in the hour -> 'abandoned' (no XP, no milestone progress).
--   * A block left on hold for more than 1 hour is also 'abandoned'.
--   * 'stopped_early' now means "cancelled" (there is no "finish early" any more).
--     The old value is kept so existing history rows stay valid.
--   * Activities grow to the canvas set. 'game' and 'timer' are timer-only: they
--     finish without a confirmation and never earn (the function enforces this).
--   * One live block per member still holds, and now covers 'awaiting_confirm' too.
--
-- Nothing is deleted or rewritten. Existing rows keep their values.
-- The reward amounts are unchanged here (reward_rules, 'focus_block_complete').

alter table public.focus_blocks drop constraint if exists focus_blocks_activity_check;
alter table public.focus_blocks add constraint focus_blocks_activity_check
  check (activity in (
    'work', 'study', 'read', 'journal', 'create',
    'cook', 'craft', 'walk', 'stretch',
    'game', 'timer'
  ));

alter table public.focus_blocks drop constraint if exists focus_blocks_status_check;
alter table public.focus_blocks add constraint focus_blocks_status_check
  check (status in ('running', 'awaiting_confirm', 'completed', 'stopped_early', 'abandoned'));

alter table public.focus_blocks
  add column if not exists timer_ended_at timestamptz,   -- when the block's own timer ran out
  add column if not exists confirmed_at   timestamptz,   -- when the member tapped "I'm still here"
  add column if not exists abandon_reason text
    check (abandon_reason is null or abandon_reason in ('unconfirmed', 'paused_too_long'));

drop index if exists public.focus_blocks_one_running_idx;
create unique index focus_blocks_one_live_idx
  on public.focus_blocks (user_id) where status in ('running', 'awaiting_confirm');
