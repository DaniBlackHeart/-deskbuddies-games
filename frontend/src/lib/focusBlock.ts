// Focus Block options. Mirror of supabase/functions/_shared/focusBlock.ts (the
// server is the source of truth and re-checks everything). If you change one,
// change both.
//
// PROVISIONAL: the lengths and activity groups are the Desk Time canvas's sample
// set (26 Nov 2026), not approved policy. Reward amounts are not here at all:
// they live in the database (reward_rules, 'focus_block_complete') and the page
// only shows what the server says was paid.

export const LENGTHS = [15, 30, 45, 60, 120, 180] as const;
export const MAX_GOAL_LENGTH = 140;
/** Minutes of grace after the timer ends (and the longest a block may stay on hold). Display only; the server enforces it. */
export const GRACE_MINUTES = 60;

export const lengthLabel = (m: number) => (m < 60 ? `${m} min` : `${m / 60} hr`);

export const ACTIVITY_GROUPS = [
  { head: "Work and study", items: [{ id: "work", label: "Work" }, { id: "study", label: "Study" }] },
  { head: "Read and write", items: [{ id: "read", label: "Read" }, { id: "journal", label: "Journal" }] },
  { head: "Make", items: [{ id: "create", label: "Create" }, { id: "cook", label: "Cook" }, { id: "craft", label: "Craft" }] },
  { head: "Move", items: [{ id: "walk", label: "Walk" }, { id: "stretch", label: "Stretch" }] },
  { head: "Just a timer, no rewards", items: [{ id: "game", label: "Gaming" }, { id: "timer", label: "Other timer" }] },
] as const;

export const ACTIVITIES: readonly { readonly id: string; readonly label: string }[] = ACTIVITY_GROUPS.flatMap((g) => [...g.items]);
export type ActivityId = (typeof ACTIVITY_GROUPS)[number]["items"][number]["id"];

export const NO_REWARD_ACTIVITIES: readonly string[] = ["game", "timer"];
export const earnsReward = (id: string) => !NO_REWARD_ACTIVITIES.includes(id);

export const activityLabel = (id: string) =>
  id === "game" ? "Gaming (timer only)" : id === "timer" ? "Timer only" : (ACTIVITIES.find((a) => a.id === id)?.label ?? id);
