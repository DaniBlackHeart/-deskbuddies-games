// What a Keepsake step says it was for, in plain generic words (placeholder wording; no member content ever).
// Shared by the Buddybook and the Brag Shelf editor.
export function stepLine(k: { key: string; name: string; threshold: number }): string {
  const n = k.threshold;
  switch (k.key) {
    case "keep_streak": return `Kept a ${n}-day streak`;
    case "keep_seat": return `Checked in on ${n} different days`;
    case "keep_seasons": return `Checked in across ${n} different months`;
    case "keep_welcome_back": return "Came back after 7 or more days away";
    case "keep_focus": return `Finished ${n} Focus Blocks`;
    case "keep_long_haul": return `Finished a Focus Block on ${n} different days`;
    case "keep_brain_break": return `Finished Five Tiles on ${n} different days`;
    case "keep_detour": return `Tried ${n} Daily Detours`;
    case "keep_many_detours": return `Tried ${n} different detour prompts`;
    case "keep_wins": return `Finished a goal in ${n} different weeks`;
    case "keep_full_week": return `Finished 3 or more goals in ${n} weeks`;
    default: return k.name;
  }
}
