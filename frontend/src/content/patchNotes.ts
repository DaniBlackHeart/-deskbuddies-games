// Full release notes, shown on the What's new page under "Full notes". Newest first.
//
// This is a plain file, edited by hand when a build is cut (no database, no Edge Function). Short announcements for the
// Highlights tab are different: those are written by an Admin in Admin > What's new posts.
//
// An entry with `draft: true` is hidden from members and only shows when running `npm run dev`. Check the wording, set
// `version` and `date`, then change `draft` to false in the same commit as the release. Keep lines short, plain and kind.
// No amounts, rankings, countdowns or anything about one member (the same Copy rules as the Admin posts).

export type NoteTag = "New" | "Better" | "Fixed";
export type PatchNote = {
  version: string; // e.g. "v0.6", matching APP_VERSION in lib/appInfo.ts
  date: string; // YYYY-MM-DD, Manila date of the release
  title: string;
  draft?: boolean;
  lines: { tag: NoteTag; text: string }[];
};

export const PATCH_NOTES: PatchNote[] = [
  {
    version: "v0.6",
    date: "2026-12-24",
    title: "DRAFT: more games, a clearer Today, and a fresh Beyond the Desk",
    draft: true,
    lines: [
      { tag: "New", text: "In Between and Bomb Party join the game rooms." },
      { tag: "New", text: "Today's rewards on Home shows what can still pay today, with a short note on how the daily limit works." },
      { tag: "New", text: "More Keepsake cards and four new stamps in Beyond the Desk and your Buddybook." },
      { tag: "Better", text: "Weekly Wins has a new set of goals, and you can start your week the moment you open it." },
      { tag: "Better", text: "Beyond the Desk now matches the design: card order, progress bars and wording." },
    ],
  },
];
