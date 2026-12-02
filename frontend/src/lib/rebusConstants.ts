// Type What You See: frontend-side copies of the lobby limits.
// Deliberately duplicated from supabase/functions/rebus-play/index.ts (that file is
// Deno-only and isn't part of the Vite bundle). Keep these in sync if the
// server-side values change.

export const REBUS_MIN_PLAYERS = 2; // Solo
export const REBUS_MAX_PLAYERS = 50;
export const REBUS_MIN_TEAMS = 2; // Teams
export const REBUS_MAX_TEAMS = 25;
