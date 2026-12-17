// Small facts the footer and the About / Privacy pages share, kept in one place.

// Build version shown in the footer ("v0.5", decision 13 Dec 2026). Change it here when a release is cut.
export const APP_VERSION = "v0.5";

// Where "Join the DeskBuddies Discord" goes. Set VITE_DISCORD_JOIN_URL in Vercel to the Apply to Join page.
// With nothing set, the About page leaves the link out rather than pointing somewhere wrong.
export const DISCORD_JOIN_URL: string = (import.meta.env.VITE_DISCORD_JOIN_URL as string | undefined) ?? "";

// The Privacy and Terms copy is a draft until a qualified reviewer has been through it (Philippine Data
// Privacy Act). While this is true, both tabs show a plain "draft" note. Set to false after the review.
export const LEGAL_IS_DRAFT = true;
