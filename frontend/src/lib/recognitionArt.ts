// Recognition trophy art for the Brag Shelf (design canvas "Brag Shelf trophies", placeholder art v0).
// 16x16 grid, one base sprite per trophy. Layers: [fill, path]; fill "O" is the outline colour (--spO / --bc-outline).
// Step marks (a spark above the cup) are drawn by code, never part of the sprite, so a higher step reads without colour.
// Tournament Runner-up and Third reuse the Champion art (the place is written as text). PLACEHOLDER: not reviewed by Rika.

export type RecLayer = [fill: string, d: string];

export const REC_ART: Record<string, RecLayer[]> = {
 "career_guest_speaker": [
  [
   "O",
   "M5 1h6v1h-6zM4 2h1v1h-1zM11 2h1v1h-1zM3 3h1v1h-1zM12 3h1v1h-1zM3 4h1v1h-1zM12 4h1v1h-1zM3 5h1v1h-1zM12 5h1v1h-1zM3 6h1v1h-1zM12 6h1v1h-1zM4 7h1v1h-1zM11 7h1v1h-1zM5 8h6v1h-6zM5 9h1v1h-1zM10 9h1v1h-1zM5 10h1v1h-1zM10 10h1v1h-1zM5 11h1v1h-1zM10 11h1v1h-1zM5 12h1v1h-1zM10 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#C8674A",
   "M5 2h5v1h-5zM4 3h1v1h-1zM6 3h1v1h-1zM8 3h1v1h-1zM10 3h1v1h-1zM4 4h2v1h-2zM7 4h1v1h-1zM9 4h1v1h-1zM4 5h1v1h-1zM6 5h1v1h-1zM8 5h1v1h-1zM10 5h1v1h-1zM5 6h1v1h-1zM7 6h1v1h-1zM9 6h1v1h-1zM6 10h4v1h-4zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M10 2h1v1h-1zM5 3h1v1h-1zM7 3h1v1h-1zM9 3h1v1h-1zM11 3h1v1h-1zM6 4h1v1h-1zM8 4h1v1h-1zM10 4h2v1h-2zM5 5h1v1h-1zM7 5h1v1h-1zM9 5h1v1h-1zM11 5h1v1h-1zM4 6h1v1h-1zM6 6h1v1h-1zM8 6h1v1h-1zM10 6h2v1h-2zM5 7h6v1h-6zM12 14h1v1h-1z"
  ],
  [
   "#F2C75C",
   "M6 9h3v1h-3zM6 11h3v1h-3z"
  ],
  [
   "#D4A23F",
   "M9 9h1v1h-1zM9 11h1v1h-1zM6 12h4v1h-4z"
  ]
 ],
 "career_host": [
  [
   "O",
   "M4 2h8v1h-8zM3 3h1v1h-1zM12 3h1v1h-1zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM13 9h1v1h-1zM3 10h1v1h-1zM12 10h1v1h-1zM3 11h1v1h-1zM6 11h6v1h-6zM3 12h1v1h-1zM5 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#93B08A",
   "M4 3h7v1h-7zM3 4h9v1h-9zM3 5h9v1h-9zM3 6h1v1h-1zM6 6h1v1h-1zM9 6h1v1h-1zM3 7h1v1h-1zM6 7h1v1h-1zM9 7h1v1h-1zM3 8h9v1h-9zM4 9h8v1h-8zM4 10h2v1h-2zM4 11h1v1h-1z"
  ],
  [
   "#6F8F67",
   "M11 3h1v1h-1zM12 4h1v1h-1zM12 5h1v1h-1zM12 6h1v1h-1zM12 7h1v1h-1zM12 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM6 10h6v1h-6zM5 11h1v1h-1zM4 12h1v1h-1z"
  ],
  [
   "#FFFAF0",
   "M4 6h2v1h-2zM7 6h2v1h-2zM10 6h2v1h-2zM4 7h2v1h-2zM7 7h2v1h-2zM10 7h2v1h-2z"
  ],
  [
   "#C8674A",
   "M3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "career_facilitator": [
  [
   "O",
   "M5 2h6v1h-6zM4 3h1v1h-1zM11 3h1v1h-1zM3 4h1v1h-1zM12 4h1v1h-1zM2 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM8 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM13 9h1v1h-1zM3 10h1v1h-1zM12 10h1v1h-1zM4 11h1v1h-1zM11 11h1v1h-1zM5 12h6v1h-6zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#B9AA9A",
   "M5 3h5v1h-5zM4 4h2v1h-2zM10 4h1v1h-1zM3 5h2v1h-2zM11 5h1v1h-1zM3 6h2v1h-2zM11 6h1v1h-1zM3 7h2v1h-2zM11 7h1v1h-1zM3 8h2v1h-2zM11 8h1v1h-1zM4 9h1v1h-1zM11 9h1v1h-1zM10 10h1v1h-1z"
  ],
  [
   "#968675",
   "M10 3h1v1h-1zM11 4h1v1h-1zM12 5h1v1h-1zM12 6h1v1h-1zM12 7h1v1h-1zM12 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM4 10h1v1h-1zM11 10h1v1h-1zM5 11h6v1h-6z"
  ],
  [
   "#FFFAF0",
   "M6 4h4v1h-4zM5 5h4v1h-4zM5 6h3v1h-3zM10 6h1v1h-1zM5 7h2v1h-2zM9 7h2v1h-2zM5 8h2v1h-2zM9 8h2v1h-2zM5 9h1v1h-1zM8 9h3v1h-3zM7 10h3v1h-3z"
  ],
  [
   "#C8674A",
   "M9 5h2v1h-2zM8 6h2v1h-2zM7 7h1v1h-1zM3 14h9v1h-9z"
  ],
  [
   "#6F8F67",
   "M7 8h2v1h-2zM6 9h2v1h-2zM5 10h2v1h-2z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "mod_term": [
  [
   "O",
   "M3 1h10v1h-10zM2 2h1v1h-1zM13 2h1v1h-1zM2 3h1v1h-1zM13 3h1v1h-1zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM12 8h1v1h-1zM3 9h1v1h-1zM11 9h1v1h-1zM4 10h1v1h-1zM10 10h1v1h-1zM5 11h1v1h-1zM9 11h1v1h-1zM6 12h1v1h-1zM8 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#93B08A",
   "M3 2h9v1h-9zM3 3h9v1h-9zM3 4h4v1h-4zM9 4h3v1h-3zM3 5h2v1h-2zM11 5h1v1h-1zM3 6h3v1h-3zM10 6h2v1h-2zM3 7h3v1h-3zM10 7h2v1h-2zM4 8h1v1h-1zM7 8h2v1h-2zM5 9h5v1h-5zM6 10h3v1h-3zM7 11h1v1h-1z"
  ],
  [
   "#6F8F67",
   "M12 2h1v1h-1zM12 3h1v1h-1zM12 4h1v1h-1zM12 5h1v1h-1zM12 6h1v1h-1zM12 7h1v1h-1zM3 8h1v1h-1zM11 8h1v1h-1zM4 9h1v1h-1zM10 9h1v1h-1zM5 10h1v1h-1zM9 10h1v1h-1zM6 11h1v1h-1zM8 11h1v1h-1zM7 12h1v1h-1z"
  ],
  [
   "#F2C75C",
   "M7 4h2v1h-2zM5 5h6v1h-6zM6 6h4v1h-4zM6 7h4v1h-4zM5 8h2v1h-2zM9 8h2v1h-2z"
  ],
  [
   "#C8674A",
   "M3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "event_organizer": [
  [
   "O",
   "M7 1h2v1h-2zM6 2h1v1h-1zM9 2h1v1h-1zM3 3h3v1h-3zM10 3h3v1h-3zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM6 6h4v1h-4zM13 6h1v1h-1zM2 7h1v1h-1zM6 7h1v1h-1zM8 7h2v1h-2zM13 7h1v1h-1zM3 8h3v1h-3zM8 8h1v1h-1zM10 8h3v1h-3zM5 9h1v1h-1zM8 9h1v1h-1zM10 9h1v1h-1zM6 10h1v1h-1zM8 10h2v1h-2zM7 11h3v1h-3zM8 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#F2C75C",
   "M7 2h1v1h-1zM6 3h1v1h-1zM8 3h1v1h-1zM7 4h2v1h-2z"
  ],
  [
   "#D4A23F",
   "M8 2h1v1h-1zM9 3h1v1h-1zM6 4h1v1h-1zM9 4h1v1h-1zM7 5h2v1h-2z"
  ],
  [
   "#FFFAF0",
   "M7 3h1v1h-1zM3 5h1v1h-1zM11 5h1v1h-1z"
  ],
  [
   "#C8674A",
   "M3 4h3v1h-3zM4 5h1v1h-1zM3 6h2v1h-2zM3 14h9v1h-9z"
  ],
  [
   "#93B08A",
   "M10 4h2v1h-2zM10 5h1v1h-1zM10 6h2v1h-2z"
  ],
  [
   "#6F8F67",
   "M12 4h1v1h-1zM12 5h1v1h-1zM12 6h1v1h-1zM10 7h3v1h-3z"
  ],
  [
   "#9F4C35",
   "M5 5h1v1h-1zM5 6h1v1h-1zM3 7h3v1h-3zM12 14h1v1h-1z"
  ]
 ],
 "club_president": [
  [
   "#F2C75C",
   "M7 3h2v1h-2zM3 5h1v1h-1zM12 5h1v1h-1zM3 10h9v1h-9zM3 11h1v1h-1zM5 11h2v1h-2zM9 11h2v1h-2z"
  ],
  [
   "O",
   "M6 4h1v1h-1zM9 4h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM2 6h1v1h-1zM4 6h2v1h-2zM10 6h2v1h-2zM13 6h1v1h-1zM2 7h1v1h-1zM5 7h1v1h-1zM10 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM13 9h1v1h-1zM2 10h1v1h-1zM13 10h1v1h-1zM2 11h1v1h-1zM13 11h1v1h-1zM2 12h1v1h-1zM13 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#E0894A",
   "M7 4h1v1h-1zM7 5h1v1h-1zM6 6h3v1h-3zM3 7h1v1h-1zM6 7h3v1h-3zM11 7h1v1h-1zM3 8h9v1h-9zM3 9h9v1h-9z"
  ],
  [
   "#B8672F",
   "M8 4h1v1h-1zM8 5h1v1h-1zM3 6h1v1h-1zM9 6h1v1h-1zM12 6h1v1h-1zM4 7h1v1h-1zM9 7h1v1h-1zM12 7h1v1h-1zM12 8h1v1h-1zM12 9h1v1h-1z"
  ],
  [
   "#D4A23F",
   "M12 10h1v1h-1zM12 11h1v1h-1zM3 12h10v1h-10z"
  ],
  [
   "#C8674A",
   "M4 11h1v1h-1zM7 11h2v1h-2zM11 11h1v1h-1zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "beta_tester": [
  [
   "O",
   "M6 1h4v1h-4zM5 2h1v1h-1zM10 2h1v1h-1zM6 3h1v1h-1zM9 3h1v1h-1zM6 4h1v1h-1zM9 4h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM5 6h1v1h-1zM10 6h1v1h-1zM4 7h1v1h-1zM11 7h1v1h-1zM4 8h1v1h-1zM11 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM3 10h1v1h-1zM12 10h1v1h-1zM3 11h1v1h-1zM12 11h1v1h-1zM2 12h1v1h-1zM13 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#FFFAF0",
   "M6 2h4v1h-4zM9 10h1v1h-1zM6 11h1v1h-1zM8 12h1v1h-1z"
  ],
  [
   "#F4E4C4",
   "M7 3h1v1h-1zM7 4h1v1h-1zM7 5h1v1h-1zM6 6h3v1h-3zM5 7h5v1h-5zM5 8h5v1h-5zM4 9h7v1h-7z"
  ],
  [
   "#DCC59A",
   "M8 3h1v1h-1zM8 4h1v1h-1zM8 5h1v1h-1zM9 6h1v1h-1zM10 7h1v1h-1zM10 8h1v1h-1zM11 9h1v1h-1z"
  ],
  [
   "#93B08A",
   "M4 10h5v1h-5zM10 10h1v1h-1zM4 11h2v1h-2zM7 11h4v1h-4z"
  ],
  [
   "#6F8F67",
   "M11 10h1v1h-1zM11 11h1v1h-1zM3 12h5v1h-5zM9 12h4v1h-4z"
  ],
  [
   "#C8674A",
   "M3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "debbie_builder": [
  [
   "O",
   "M6 4h4v1h-4zM5 5h1v1h-1zM10 5h1v1h-1zM4 6h1v1h-1zM11 6h1v1h-1zM4 7h1v1h-1zM11 7h1v1h-1zM3 8h1v1h-1zM12 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM2 10h2v1h-2zM12 10h2v1h-2zM1 11h1v1h-1zM14 11h1v1h-1zM1 12h1v1h-1zM14 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#E0894A",
   "M6 5h1v1h-1zM5 6h2v1h-2zM9 6h1v1h-1zM6 7h1v1h-1zM9 7h1v1h-1zM4 8h1v1h-1zM6 8h1v1h-1zM9 8h2v1h-2zM5 9h2v1h-2zM9 9h2v1h-2zM4 10h3v1h-3zM9 10h2v1h-2z"
  ],
  [
   "#F2C75C",
   "M7 5h2v1h-2zM7 6h2v1h-2zM7 7h2v1h-2zM7 8h2v1h-2zM7 9h2v1h-2zM7 10h2v1h-2zM2 11h11v1h-11z"
  ],
  [
   "#B8672F",
   "M9 5h1v1h-1zM10 6h1v1h-1zM10 7h1v1h-1zM11 8h1v1h-1zM11 9h1v1h-1zM11 10h1v1h-1z"
  ],
  [
   "#FFFAF0",
   "M5 7h1v1h-1zM5 8h1v1h-1zM4 9h1v1h-1z"
  ],
  [
   "#D4A23F",
   "M13 11h1v1h-1zM2 12h12v1h-12z"
  ],
  [
   "#C8674A",
   "M3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "good_catch": [
  [
   "O",
   "M4 2h5v1h-5zM3 3h1v1h-1zM9 3h1v1h-1zM2 4h1v1h-1zM10 4h1v1h-1zM2 5h1v1h-1zM5 5h1v1h-1zM8 5h1v1h-1zM11 5h1v1h-1zM2 6h1v1h-1zM11 6h1v1h-1zM2 7h1v1h-1zM11 7h1v1h-1zM2 8h1v1h-1zM5 8h1v1h-1zM8 8h1v1h-1zM10 8h1v1h-1zM3 9h1v1h-1zM9 9h1v1h-1zM11 9h1v1h-1zM4 10h6v1h-6zM12 10h1v1h-1zM9 11h1v1h-1zM13 11h1v1h-1zM10 12h1v1h-1zM13 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#C8674A",
   "M4 3h4v1h-4zM3 4h2v1h-2zM3 5h1v1h-1zM9 5h1v1h-1zM3 6h1v1h-1zM9 6h1v1h-1zM3 7h1v1h-1zM9 7h1v1h-1zM4 8h1v1h-1zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M8 3h1v1h-1zM9 4h1v1h-1zM10 5h1v1h-1zM10 6h1v1h-1zM10 7h1v1h-1zM3 8h1v1h-1zM9 8h1v1h-1zM4 9h5v1h-5zM12 14h1v1h-1z"
  ],
  [
   "#FFFAF0",
   "M5 4h4v1h-4zM4 5h1v1h-1zM6 5h2v1h-2zM4 6h2v1h-2zM8 6h1v1h-1zM4 7h2v1h-2zM8 7h1v1h-1zM6 8h2v1h-2z"
  ],
  [
   "#4D6B52",
   "M6 6h2v1h-2zM6 7h2v1h-2z"
  ],
  [
   "#B8672F",
   "M10 9h1v1h-1zM11 10h1v1h-1zM10 11h1v1h-1zM12 11h1v1h-1zM11 12h2v1h-2z"
  ],
  [
   "#E0894A",
   "M10 10h1v1h-1zM11 11h1v1h-1z"
  ]
 ],
 "welcome_committee": [
  [
   "O",
   "M4 4h3v1h-3zM9 4h3v1h-3zM3 5h1v1h-1zM7 5h2v1h-2zM12 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM4 10h1v1h-1zM11 10h1v1h-1zM5 11h1v1h-1zM10 11h1v1h-1zM6 12h1v1h-1zM9 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#C8674A",
   "M4 5h2v1h-2zM9 5h2v1h-2zM3 6h2v1h-2zM6 6h6v1h-6zM3 7h1v1h-1zM6 7h6v1h-6zM4 8h8v1h-8zM5 9h6v1h-6zM6 10h4v1h-4zM7 11h2v1h-2zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M6 5h1v1h-1zM11 5h1v1h-1zM12 6h1v1h-1zM12 7h1v1h-1zM3 8h1v1h-1zM12 8h1v1h-1zM4 9h1v1h-1zM11 9h1v1h-1zM5 10h1v1h-1zM10 10h1v1h-1zM6 11h1v1h-1zM9 11h1v1h-1zM7 12h2v1h-2zM12 14h1v1h-1z"
  ],
  [
   "#FFFAF0",
   "M5 6h1v1h-1zM4 7h2v1h-2z"
  ]
 ],
 "contest_winner": [
  [
   "O",
   "M6 0h4v1h-4zM5 1h1v1h-1zM10 1h1v1h-1zM4 2h1v1h-1zM11 2h1v1h-1zM3 3h1v1h-1zM12 3h1v1h-1zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM13 7h1v1h-1zM3 8h1v1h-1zM12 8h1v1h-1zM4 9h1v1h-1zM11 9h1v1h-1zM4 10h1v1h-1zM12 10h1v1h-1zM4 11h1v1h-1zM8 11h1v1h-1zM12 11h1v1h-1zM4 12h1v1h-1zM6 12h1v1h-1zM8 12h1v1h-1zM10 12h1v1h-1zM12 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#C8674A",
   "M6 1h3v1h-3zM5 2h5v1h-5zM4 3h3v1h-3zM9 3h2v1h-2zM3 4h3v1h-3zM10 4h2v1h-2zM3 5h2v1h-2zM11 5h1v1h-1zM3 6h2v1h-2zM11 6h1v1h-1zM4 7h2v1h-2zM10 7h2v1h-2zM5 8h2v1h-2zM9 8h2v1h-2zM5 9h5v1h-5zM6 10h2v1h-2zM9 10h1v1h-1zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M9 1h1v1h-1zM10 2h1v1h-1zM11 3h1v1h-1zM12 4h1v1h-1zM12 5h1v1h-1zM12 6h1v1h-1zM3 7h1v1h-1zM12 7h1v1h-1zM4 8h1v1h-1zM11 8h1v1h-1zM10 9h1v1h-1zM8 10h1v1h-1zM12 14h1v1h-1z"
  ],
  [
   "#F2C75C",
   "M7 3h2v1h-2zM6 4h4v1h-4zM5 5h2v1h-2zM9 5h2v1h-2zM5 6h6v1h-6zM6 7h4v1h-4zM7 8h2v1h-2z"
  ],
  [
   "#FFFAF0",
   "M7 5h2v1h-2z"
  ],
  [
   "#93B08A",
   "M5 10h1v1h-1zM10 10h1v1h-1zM5 11h1v1h-1zM9 11h1v1h-1z"
  ],
  [
   "#6F8F67",
   "M11 10h1v1h-1zM6 11h2v1h-2zM10 11h2v1h-2zM5 12h1v1h-1zM7 12h1v1h-1zM9 12h1v1h-1zM11 12h1v1h-1z"
  ]
 ],
 "tournament_champion": [
  [
   "O",
   "M6 4h4v1h-4zM5 5h1v1h-1zM10 5h1v1h-1zM5 6h1v1h-1zM10 6h1v1h-1zM2 7h4v1h-4zM10 7h1v1h-1zM1 8h1v1h-1zM5 8h1v1h-1zM10 8h4v1h-4zM1 9h1v1h-1zM5 9h1v1h-1zM10 9h1v1h-1zM14 9h1v1h-1zM1 10h1v1h-1zM5 10h1v1h-1zM10 10h1v1h-1zM14 10h1v1h-1zM1 11h1v1h-1zM5 11h1v1h-1zM10 11h1v1h-1zM14 11h1v1h-1zM1 12h1v1h-1zM5 12h1v1h-1zM10 12h1v1h-1zM14 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#F2C75C",
   "M6 5h3v1h-3zM6 6h2v1h-2zM6 7h1v1h-1zM6 8h2v1h-2zM6 9h2v1h-2zM6 10h3v1h-3zM6 11h3v1h-3z"
  ],
  [
   "#D4A23F",
   "M9 5h1v1h-1zM9 6h1v1h-1zM9 7h1v1h-1zM9 8h1v1h-1zM9 9h1v1h-1zM9 10h1v1h-1zM9 11h1v1h-1zM6 12h4v1h-4z"
  ],
  [
   "#FFFAF0",
   "M8 6h1v1h-1zM7 7h2v1h-2zM8 8h1v1h-1zM8 9h1v1h-1zM3 10h1v1h-1zM12 11h1v1h-1z"
  ],
  [
   "#B9AA9A",
   "M2 8h2v1h-2zM2 9h2v1h-2zM2 10h1v1h-1zM2 11h2v1h-2z"
  ],
  [
   "#968675",
   "M4 8h1v1h-1zM4 9h1v1h-1zM4 10h1v1h-1zM4 11h1v1h-1zM2 12h3v1h-3z"
  ],
  [
   "#E0894A",
   "M11 9h2v1h-2zM11 10h2v1h-2zM11 11h1v1h-1z"
  ],
  [
   "#B8672F",
   "M13 9h1v1h-1zM13 10h1v1h-1zM13 11h1v1h-1zM11 12h3v1h-3z"
  ],
  [
   "#C8674A",
   "M3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 14h1v1h-1z"
  ]
 ],
 "server_anniversary": [
  [
   "O",
   "M7 1h2v1h-2zM6 2h1v1h-1zM9 2h1v1h-1zM6 3h1v1h-1zM9 3h1v1h-1zM4 4h3v1h-3zM9 4h3v1h-3zM3 5h1v1h-1zM12 5h1v1h-1zM3 6h1v1h-1zM12 6h1v1h-1zM3 7h1v1h-1zM12 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM13 9h1v1h-1zM2 10h1v1h-1zM13 10h1v1h-1zM2 11h1v1h-1zM13 11h1v1h-1zM2 12h1v1h-1zM13 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#F2C75C",
   "M7 2h1v1h-1zM3 10h10v1h-10z"
  ],
  [
   "#D4A23F",
   "M8 2h1v1h-1z"
  ],
  [
   "#93B08A",
   "M7 3h1v1h-1zM7 4h1v1h-1z"
  ],
  [
   "#6F8F67",
   "M8 3h1v1h-1zM8 4h1v1h-1z"
  ],
  [
   "#F4E4C4",
   "M4 5h7v1h-7zM4 6h7v1h-7zM4 7h7v1h-7z"
  ],
  [
   "#DCC59A",
   "M11 5h1v1h-1zM11 6h1v1h-1zM11 7h1v1h-1z"
  ],
  [
   "#C8674A",
   "M3 8h2v1h-2zM6 8h2v1h-2zM9 8h1v1h-1zM11 8h1v1h-1zM3 9h9v1h-9zM3 11h9v1h-9zM3 14h9v1h-9z"
  ],
  [
   "#FFFAF0",
   "M5 8h1v1h-1zM8 8h1v1h-1zM10 8h1v1h-1z"
  ],
  [
   "#9F4C35",
   "M12 8h1v1h-1zM12 9h1v1h-1zM12 11h1v1h-1zM3 12h10v1h-10zM12 14h1v1h-1z"
  ]
 ],
 "flagship_event": [
  [
   "O",
   "M3 3h10v1h-10zM2 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM13 5h1v1h-1zM3 6h1v1h-1zM12 6h1v1h-1zM3 7h1v1h-1zM12 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM13 9h1v1h-1zM2 10h1v1h-1zM13 10h1v1h-1zM3 11h10v1h-10zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#C8674A",
   "M3 4h9v1h-9zM4 5h2v1h-2zM7 5h2v1h-2zM10 5h2v1h-2zM4 6h4v1h-4zM4 7h2v1h-2zM7 7h2v1h-2zM10 7h1v1h-1zM3 8h5v1h-5zM11 8h1v1h-1zM3 9h3v1h-3zM7 9h5v1h-5zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M12 4h1v1h-1zM3 5h1v1h-1zM12 5h1v1h-1zM11 6h1v1h-1zM11 7h1v1h-1zM12 8h1v1h-1zM12 9h1v1h-1zM3 10h10v1h-10zM12 14h1v1h-1z"
  ],
  [
   "#FFFAF0",
   "M6 5h1v1h-1zM6 7h1v1h-1zM6 9h1v1h-1z"
  ],
  [
   "#F2C75C",
   "M9 5h1v1h-1zM8 6h3v1h-3zM9 7h1v1h-1zM8 8h3v1h-3z"
  ]
 ],
 "founding_member": [
  [
   "O",
   "M7 1h2v1h-2zM6 2h1v1h-1zM9 2h1v1h-1zM5 3h1v1h-1zM10 3h1v1h-1zM4 4h1v1h-1zM11 4h1v1h-1zM3 5h1v1h-1zM12 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM3 7h1v1h-1zM12 7h1v1h-1zM3 8h1v1h-1zM6 8h4v1h-4zM12 8h1v1h-1zM3 9h1v1h-1zM6 9h1v1h-1zM9 9h1v1h-1zM12 9h1v1h-1zM3 10h1v1h-1zM6 10h1v1h-1zM9 10h1v1h-1zM12 10h1v1h-1zM3 11h1v1h-1zM6 11h4v1h-4zM12 11h1v1h-1zM3 12h1v1h-1zM12 12h1v1h-1zM2 13h12v1h-12zM2 14h1v1h-1zM13 14h1v1h-1zM2 15h12v1h-12z"
  ],
  [
   "#C8674A",
   "M7 2h1v1h-1zM6 3h2v1h-2zM5 4h5v1h-5zM4 5h2v1h-2zM8 5h3v1h-3zM3 6h9v1h-9zM3 14h9v1h-9z"
  ],
  [
   "#9F4C35",
   "M8 2h1v1h-1zM9 3h1v1h-1zM10 4h1v1h-1zM11 5h1v1h-1zM12 6h1v1h-1zM12 14h1v1h-1z"
  ],
  [
   "#93B08A",
   "M8 3h1v1h-1zM6 5h1v1h-1z"
  ],
  [
   "#6F8F67",
   "M7 5h1v1h-1z"
  ],
  [
   "#F4E4C4",
   "M4 7h7v1h-7zM4 8h2v1h-2zM10 8h1v1h-1zM4 9h2v1h-2zM10 9h1v1h-1zM4 10h2v1h-2zM10 10h1v1h-1zM4 11h2v1h-2zM10 11h1v1h-1zM4 12h7v1h-7z"
  ],
  [
   "#DCC59A",
   "M11 7h1v1h-1zM11 8h1v1h-1zM11 9h1v1h-1zM11 10h1v1h-1zM11 11h1v1h-1zM11 12h1v1h-1z"
  ],
  [
   "#F2C75C",
   "M7 9h2v1h-2z"
  ],
  [
   "#D4A23F",
   "M7 10h2v1h-2z"
  ]
 ]
};

export const REC_ALIAS: Record<string, string> = { tournament_runner_up: "tournament_champion", tournament_third: "tournament_champion" };

/** Spark marks above the cup: step 2 has one, step 3 has two (path data from the canvas). */
export const REC_SPARK = {
  2: "M14 0h1v1h-1zM13 1h3v1h-3zM14 2h1v1h-1z",
  3: "M1 0h1v1h-1zM14 0h1v1h-1zM0 1h3v1h-3zM13 1h3v1h-3zM1 2h1v1h-1zM14 2h1v1h-1z",
} as const;
