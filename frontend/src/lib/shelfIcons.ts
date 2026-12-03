// Pixel icons for Keepsake cards on the Brag Shelf, taken from the design canvas (EditShelf). 16x16 grid, code-drawn
// placeholders. "O" is the outline, which follows the page theme (--bc-outline) so it stays readable in light and dark.
export type ShelfIconPath = { d: string; fill: string };
export const SHELF_ICONS: Record<"keep" | "detour" | "wins", ShelfIconPath[]> = {
 "keep": [
  {
   "d": "M6 6h4v1h-4zM4 7h8v1h-8zM4 8h1v1h-1zM7 8h2v1h-2zM11 8h1v1h-1zM4 9h1v1h-1zM11 9h1v1h-1zM3 10h3v1h-3zM10 10h3v1h-3zM4 11h3v1h-3zM9 11h3v1h-3zM4 12h8v1h-8zM4 13h8v1h-8zM6 14h4v1h-4z",
   "fill": "#F2C766"
  },
  {
   "d": "M5 8h2v1h-2zM9 8h2v1h-2zM5 9h6v1h-6zM6 10h4v1h-4zM7 11h2v1h-2z",
   "fill": "#D9774F"
  },
  {
   "d": "M3 0h1v1h-1zM12 0h1v1h-1zM4 1h1v1h-1zM11 1h1v1h-1zM5 2h1v1h-1zM10 2h1v1h-1zM6 3h1v1h-1zM9 3h1v1h-1zM6 5h4v1h-4zM4 6h2v1h-2zM10 6h2v1h-2zM3 7h1v1h-1zM12 7h1v1h-1zM3 8h1v1h-1zM12 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM2 10h1v1h-1zM13 10h1v1h-1zM3 11h1v1h-1zM12 11h1v1h-1zM3 12h1v1h-1zM12 12h1v1h-1zM3 13h1v1h-1zM12 13h1v1h-1zM4 14h2v1h-2zM10 14h2v1h-2zM6 15h4v1h-4z",
   "fill": "O"
  }
 ],
 "detour": [
  {
   "d": "M3 3h9v1h-9zM3 4h10v1h-10zM3 5h9v1h-9zM9 12h2v1h-2z",
   "fill": "#FBF4E8"
  },
  {
   "d": "M4 9h9v1h-9zM3 10h11v1h-11zM4 11h9v1h-9z",
   "fill": "#D9774F"
  },
  {
   "d": "M7 1h2v1h-2zM7 6h2v1h-2zM7 7h2v1h-2zM7 13h2v1h-2zM7 14h2v1h-2z",
   "fill": "#C99A62"
  },
  {
   "d": "M7 0h2v1h-2zM6 1h1v1h-1zM9 1h1v1h-1zM2 2h10v1h-10zM2 3h1v1h-1zM12 3h1v1h-1zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM12 5h1v1h-1zM2 6h5v1h-5zM9 6h4v1h-4zM6 7h1v1h-1zM9 7h1v1h-1zM4 8h10v1h-10zM3 9h1v1h-1zM13 9h1v1h-1zM2 10h1v1h-1zM14 10h1v1h-1zM3 11h1v1h-1zM13 11h1v1h-1zM4 12h5v1h-5zM11 12h1v1h-1zM6 13h1v1h-1zM9 13h1v1h-1zM6 14h1v1h-1zM9 14h1v1h-1zM4 15h8v1h-8z",
   "fill": "O"
  }
 ],
 "wins": [
  {
   "d": "M3 3h2v1h-2zM11 3h2v1h-2zM3 4h10v1h-10zM3 5h10v1h-10zM3 6h1v1h-1zM6 6h1v1h-1zM12 6h1v1h-1zM3 7h1v1h-1zM6 7h7v1h-7zM3 8h10v1h-10zM3 9h1v1h-1zM6 9h1v1h-1zM12 9h1v1h-1zM3 10h1v1h-1zM6 10h7v1h-7zM3 11h10v1h-10zM3 12h1v1h-1zM6 12h1v1h-1zM12 12h1v1h-1zM3 13h1v1h-1zM6 13h7v1h-7zM3 14h10v1h-10z",
   "fill": "#FBF4E8"
  },
  {
   "d": "M4 6h2v1h-2zM4 7h2v1h-2zM4 9h2v1h-2zM4 10h2v1h-2zM4 12h2v1h-2zM4 13h2v1h-2z",
   "fill": "#8FA98A"
  },
  {
   "d": "M6 1h4v1h-4zM6 2h4v1h-4z",
   "fill": "#F2C766"
  },
  {
   "d": "M5 0h6v1h-6zM5 1h1v1h-1zM10 1h1v1h-1zM2 2h4v1h-4zM10 2h4v1h-4zM2 3h1v1h-1zM5 3h6v1h-6zM13 3h1v1h-1zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM7 6h5v1h-5zM13 6h1v1h-1zM2 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM7 9h5v1h-5zM13 9h1v1h-1zM2 10h1v1h-1zM13 10h1v1h-1zM2 11h1v1h-1zM13 11h1v1h-1zM2 12h1v1h-1zM7 12h5v1h-5zM13 12h1v1h-1zM2 13h1v1h-1zM13 13h1v1h-1zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z",
   "fill": "O"
  }
 ]
};

/** "Keepsake · silver", "Desk Buddy" */
export function trophyKindLine(kind: string, tier: "bronze" | "silver" | "gold" | null): string {
  return kind === "buddy" ? "Desk Buddy" : kind === "trophy" ? "Recognition" : `Keepsake · ${tier ?? "bronze"}`;
}

