// Little Gifts art (locked, from the "Debbie Desk Finds" design). Same format as findsArt.ts:
// "O" layers are the outline and follow --spO so they work in light and dark.
// Little Gifts are not for sale yet; these only draw the "coming later" card.

import type { FindsArt } from "./findsArt";

export const GIFT_ART: Record<string, FindsArt> = {
  kape: { w: 16, h: 16, layers: [
    ["var(--spO,#4A3228)", "M3 4h8v1h-8zM2 5h1v1h-1zM11 5h3v1h-3zM2 6h1v1h-1zM14 6h1v1h-1zM2 7h1v1h-1zM12 7h1v1h-1zM14 7h1v1h-1zM2 8h1v1h-1zM12 8h1v1h-1zM14 8h1v1h-1zM2 9h1v1h-1zM14 9h1v1h-1zM2 10h1v1h-1zM11 10h3v1h-3zM2 11h1v1h-1zM11 11h2v1h-2zM1 12h1v1h-1zM13 12h1v1h-1zM1 13h1v1h-1zM13 13h1v1h-1zM2 14h11v1h-11z"],
    ["#9B5F3A", "M3 5h8v1h-8zM3 6h8v1h-8z"],
    ["#A8A79F", "M5 1h1v1h-1zM8 1h1v1h-1zM6 2h1v1h-1zM9 2h1v1h-1zM5 3h1v1h-1zM8 3h1v1h-1z"],
    ["#E3D0B2", "M2 13h11v1h-11z"],
    ["#F6EBD9", "M2 12h11v1h-11z"],
    ["#FFF8EC", "M11 6h3v1h-3zM3 7h9v1h-9zM13 7h1v1h-1zM3 8h9v1h-9zM13 8h1v1h-1zM3 9h11v1h-11zM3 10h8v1h-8zM3 11h8v1h-8z"],
  ] },
  pandesal: { w: 16, h: 16, layers: [
    ["var(--spO,#4A3228)", "M9 3h4v1h-4zM8 4h1v1h-1zM13 4h1v1h-1zM3 5h5v1h-5zM14 5h1v1h-1zM2 6h1v1h-1zM7 6h1v1h-1zM14 6h1v1h-1zM1 7h1v1h-1zM15 7h1v1h-1zM0 8h1v1h-1zM15 8h1v1h-1zM0 9h1v1h-1zM15 9h1v1h-1zM0 10h1v1h-1zM14 10h1v1h-1zM0 11h1v1h-1zM14 11h1v1h-1zM1 12h1v1h-1zM8 12h1v1h-1zM13 12h1v1h-1zM2 13h1v1h-1zM7 13h1v1h-1zM9 13h4v1h-4zM3 14h4v1h-4z"],
    ["#A8703A", "M9 7h4v1h-4zM3 9h4v1h-4zM14 9h1v1h-1zM1 11h1v1h-1zM8 11h1v1h-1zM13 11h1v1h-1zM2 12h1v1h-1zM7 12h1v1h-1zM9 12h4v1h-4zM3 13h4v1h-4z"],
    ["#D49A52", "M9 4h4v1h-4zM8 5h2v1h-2zM11 5h3v1h-3zM3 6h4v1h-4zM8 6h6v1h-6zM2 7h1v1h-1zM4 7h1v1h-1zM6 7h3v1h-3zM13 7h2v1h-2zM1 8h14v1h-14zM1 9h2v1h-2zM7 9h5v1h-5zM13 9h1v1h-1zM1 10h7v1h-7zM9 10h5v1h-5zM2 11h6v1h-6zM9 11h4v1h-4zM3 12h4v1h-4z"],
    ["#F6EBD9", "M10 5h1v1h-1zM3 7h1v1h-1zM5 7h1v1h-1zM12 9h1v1h-1zM8 10h1v1h-1z"],
  ] },
  sampaguita: { w: 16, h: 16, layers: [
    ["var(--spO,#4A3228)", "M4 2h1v1h-1zM11 2h1v1h-1zM3 3h1v1h-1zM5 3h1v1h-1zM10 3h1v1h-1zM12 3h1v1h-1zM2 4h2v1h-2zM5 4h2v1h-2zM9 4h2v1h-2zM13 4h1v1h-1zM1 5h1v1h-1zM7 5h2v1h-2zM14 5h1v1h-1zM2 6h2v1h-2zM5 6h2v1h-2zM9 6h1v1h-1zM12 6h2v1h-2zM3 7h1v1h-1zM5 7h1v1h-1zM8 7h1v1h-1zM10 7h1v1h-1zM12 7h1v1h-1zM4 8h1v1h-1zM7 8h1v1h-1zM9 8h4v1h-4zM2 9h5v1h-5zM8 9h2v1h-2zM13 9h1v1h-1zM1 10h1v1h-1zM7 10h2v1h-2zM14 10h1v1h-1zM0 11h1v1h-1zM6 11h1v1h-1zM8 11h1v1h-1zM14 11h1v1h-1zM0 12h1v1h-1zM6 12h1v1h-1zM9 12h1v1h-1zM13 12h1v1h-1zM1 13h1v1h-1zM5 13h1v1h-1zM10 13h3v1h-3zM2 14h3v1h-3z"],
    ["#5E7A5A", "M12 4h1v1h-1zM10 6h1v1h-1zM9 7h1v1h-1zM8 8h1v1h-1zM7 9h1v1h-1zM5 10h2v1h-2zM9 11h1v1h-1zM13 11h1v1h-1zM1 12h1v1h-1zM5 12h1v1h-1zM10 12h3v1h-3zM2 13h3v1h-3z"],
    ["#8FA98A", "M10 9h3v1h-3zM2 10h3v1h-3zM9 10h5v1h-5zM1 11h5v1h-5zM10 11h3v1h-3zM2 12h3v1h-3z"],
    ["#F2C766", "M4 5h1v1h-1zM11 5h1v1h-1z"],
    ["#FFF8EC", "M4 3h1v1h-1zM11 3h1v1h-1zM4 4h1v1h-1zM11 4h1v1h-1zM2 5h2v1h-2zM5 5h2v1h-2zM9 5h2v1h-2zM12 5h2v1h-2zM4 6h1v1h-1zM11 6h1v1h-1zM4 7h1v1h-1zM11 7h1v1h-1z"],
  ] },
  halo_halo: { w: 16, h: 16, layers: [
    ["var(--spO,#4A3228)", "M9 0h1v1h-1zM5 1h2v1h-2zM8 1h1v1h-1zM10 1h1v1h-1zM4 2h1v1h-1zM7 2h2v1h-2zM11 2h1v1h-1zM3 3h1v1h-1zM12 3h1v1h-1zM3 4h1v1h-1zM12 4h1v1h-1zM3 5h1v1h-1zM13 5h1v1h-1zM3 6h1v1h-1zM12 6h1v1h-1zM3 7h1v1h-1zM12 7h1v1h-1zM3 8h1v1h-1zM12 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM3 10h1v1h-1zM12 10h1v1h-1zM3 11h1v1h-1zM12 11h1v1h-1zM3 12h1v1h-1zM12 12h1v1h-1zM3 13h1v1h-1zM12 13h1v1h-1zM3 14h1v1h-1zM12 14h1v1h-1zM4 15h8v1h-8z"],
    ["#6E4F7E", "M4 14h8v1h-8z"],
    ["#8E6A9E", "M4 6h8v1h-8zM4 7h8v1h-8zM4 13h8v1h-8z"],
    ["#9E4A30", "M4 10h8v1h-8z"],
    ["#CFCEC5", "M9 1h1v1h-1zM10 2h1v1h-1zM11 3h1v1h-1zM11 4h1v1h-1zM12 5h1v1h-1z"],
    ["#F2C766", "M4 11h8v1h-8zM4 12h8v1h-8z"],
    ["#F6EBD9", "M4 8h8v1h-8zM4 9h8v1h-8z"],
    ["#FFF8EC", "M5 2h2v1h-2zM9 2h1v1h-1zM4 3h7v1h-7zM4 4h7v1h-7zM4 5h8v1h-8z"],
  ] },
  cake_slice: { w: 16, h: 16, layers: [
    ["var(--spO,#4A3228)", "M7 0h2v1h-2zM6 1h1v1h-1zM9 1h1v1h-1zM6 2h1v1h-1zM9 2h1v1h-1zM5 3h1v1h-1zM10 3h1v1h-1zM5 4h1v1h-1zM10 4h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM14 5h1v1h-1zM2 6h12v1h-12zM15 6h1v1h-1zM1 7h1v1h-1zM15 7h1v1h-1zM1 8h1v1h-1zM15 8h1v1h-1zM1 9h1v1h-1zM15 9h1v1h-1zM1 10h1v1h-1zM15 10h1v1h-1zM1 11h1v1h-1zM15 11h1v1h-1zM1 12h1v1h-1zM15 12h1v1h-1zM1 13h1v1h-1zM15 13h1v1h-1zM0 14h1v1h-1zM1 15h15v1h-15z"],
    ["#8FA98A", "M7 1h2v1h-2z"],
    ["#A83A38", "M6 4h1v1h-1zM9 4h1v1h-1zM7 5h2v1h-2z"],
    ["#D9534F", "M7 2h2v1h-2zM6 3h1v1h-1zM8 3h2v1h-2zM7 4h2v1h-2z"],
    ["#E8A598", "M2 7h13v1h-13zM2 8h13v1h-13zM2 10h13v1h-13z"],
    ["#F6EBD9", "M14 6h1v1h-1zM2 9h13v1h-13zM2 11h13v1h-13zM2 12h13v1h-13zM2 13h13v1h-13z"],
    ["#FFF8EC", "M7 3h1v1h-1zM1 14h15v1h-15z"],
  ] },
};
