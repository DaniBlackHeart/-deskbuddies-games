// Focus Block options — the SERVER's source of truth. Mirror of
// frontend/src/lib/focusBlock.ts (which adds display labels). If you change one,
// change both.
//
// PROVISIONAL: the lengths and activities are the Desk Time canvas's sample set
// (26 Nov 2026), not approved policy. Custom lengths are wanted but not built.
// Reward amounts are NOT here: they live in reward_rules (event_type
// 'focus_block_complete').

export const LENGTHS = [15, 30, 45, 60, 120, 180] as const;
export const ACTIVITIES = [
  "work", "study", "read", "journal", "create", "cook", "craft", "walk", "stretch", "game", "timer",
] as const;
/** Timer-only activities: no confirmation step, never earn, never count as a finished block. */
export const NO_REWARD_ACTIVITIES = ["game", "timer"] as const;
export const MAX_GOAL_LENGTH = 140;

/** How long a member has to tap "I'm still here" after a block's timer ends, and how long a block may stay on hold. */
export const GRACE_MS = 60 * 60 * 1000;
