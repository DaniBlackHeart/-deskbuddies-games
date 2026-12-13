import type { PixelIconName } from "../components/PixelIcon";

// One place that knows how each game is reached. Hosting and spectating pages
// keep their original /mod/... URLs (the code-splitting setup depends on that
// naming), but any verified member can open them now.

export type GameKey = "trivia" | "feud" | "uno" | "impostor" | "wheel" | "rebus" | "in_between" | "bomb_party";

export type HostOptions = {
  /** Chill / Hard pacing (Trivia Night, Type What You See). */
  pace?: boolean;
  /** Solo / Team (Wheel of Fortune, Type What You See). */
  teams?: boolean;
};

/** Games where the host can pick the set / category (otherwise a random mix is used). */
export type ContentPicker = {
  param: string; // create_session body field that carries the chosen id
  label: string;
  randomLabel: string;
  randomBody?: Record<string, unknown>; // extra body when "random" is chosen
};

export type GameInfo = {
  key: GameKey;
  title: string;
  icon: PixelIconName;
  blurb: string;
  lobbyPath: string;
  hostFunction: string;
  /**
   * Set for games the server runs (no human host). Starting a game calls this
   * Edge Function's `start_game` action and opens the lobby; the member who
   * starts it gets no host controls.
   */
  startFunction?: string;
  /** The old MOD set/category page; members get the hosting view of it. UNO has none (it starts directly). */
  hostListPath?: string;
  hostPath: (sessionId: string) => string;
  spectatePath: (sessionId: string) => string;
  hostOptions: HostOptions;
  content?: ContentPicker;
  /** Extra body for create_session when a member starts a game without picking content. */
  createBody: Record<string, unknown>;
};

export const GAME_CATALOG: GameInfo[] = [
  {
    key: "trivia",
    title: "Trivia Night",
    icon: "game-trivia",
    blurb: "Trivia with a mix of multiple choice and typed answers.",
    lobbyPath: "/trivia",
    hostFunction: "trivia-host",
    startFunction: "trivia-play",
    hostListPath: "/mod/sets",
    hostPath: (id) => `/mod/host/${id}`,
    spectatePath: (id) => `/mod/spectate/${id}`,
    hostOptions: { pace: true },
    content: { param: "question_set_id", label: "Question set", randomLabel: "Random mix of all sets" },
    createBody: {},
  },
  {
    key: "uno",
    title: "UNO",
    icon: "game-uno",
    blurb: "Classic card matching.",
    lobbyPath: "/uno/lobby",
    hostFunction: "uno-host",
    startFunction: "uno-play",
    hostPath: (id) => `/mod/uno-host/${id}`,
    spectatePath: (id) => `/mod/uno-spectate/${id}`,
    hostOptions: {},
    createBody: {},
  },
  {
    key: "feud",
    title: "Family Feud",
    icon: "game-family-feud",
    blurb: "Guess the most popular answers.",
    lobbyPath: "/feud/lobby",
    hostFunction: "feud-host",
    startFunction: "feud-play",
    hostListPath: "/mod/feud-sets",
    hostPath: (id) => `/mod/feud-host/${id}`,
    spectatePath: (id) => `/mod/feud-spectate/${id}`,
    hostOptions: {},
    content: { param: "feud_set_id", label: "Set", randomLabel: "Random set" },
    createBody: {},
  },
  {
    key: "impostor",
    title: "Impostor WHO?",
    icon: "game-impostor-who",
    blurb: "Work out who is bluffing.",
    lobbyPath: "/impostor/lobby",
    hostFunction: "impostor-host",
    startFunction: "impostor-play",
    hostListPath: "/mod/impostor-categories",
    hostPath: (id) => `/mod/impostor-host/${id}`,
    spectatePath: (id) => `/mod/impostor-spectate/${id}`,
    hostOptions: {},
    content: { param: "category_id", label: "Category", randomLabel: "Random category", randomBody: { random_category: true } },
    createBody: {},
  },
  {
    key: "wheel",
    title: "Wheel of Fortune",
    icon: "game-wheel-of-fortune",
    blurb: "Spin and solve the phrase.",
    lobbyPath: "/wheel/lobby",
    hostFunction: "wheel-host",
    startFunction: "wheel-play",
    hostListPath: "/mod/wheel-categories",
    hostPath: (id) => `/mod/wheel-host/${id}`,
    spectatePath: (id) => `/mod/wheel-spectate/${id}`,
    hostOptions: { teams: true },
    createBody: {},
  },
  {
    key: "rebus",
    title: "Type What You See",
    icon: "game-type-what-you-see",
    blurb: "Type it fast and get it right.",
    lobbyPath: "/rebus/lobby",
    hostFunction: "rebus-host",
    startFunction: "rebus-play",
    hostListPath: "/mod/rebus-sets",
    hostPath: (id) => `/mod/rebus-host/${id}`,
    spectatePath: (id) => `/mod/rebus-spectate/${id}`,
    hostOptions: { pace: true, teams: true },
    createBody: {},
  },
  {
    // Server-run like UNO. It has no MOD host or spectator pages: the play page itself is the spectator view.
    key: "in_between",
    title: "In Between",
    icon: "game-in-between",
    blurb: "A quick card game: will the next card land between the other two?",
    lobbyPath: "/in-between/lobby",
    hostFunction: "in-between-play",
    startFunction: "in-between-play",
    hostPath: (id) => `/in-between/play/${id}`,
    spectatePath: (id) => `/in-between/play/${id}`,
    hostOptions: {},
    createBody: {},
  },
  {
    // Server-run like UNO and In Between: no MOD host or spectator pages, the play page is the spectator view too.
    key: "bomb_party",
    title: "Bomb Party",
    icon: "game-bomb-party",
    blurb: "Race to type a word before the bomb goes off.",
    lobbyPath: "/bomb-party/lobby",
    hostFunction: "bomb-party-play",
    startFunction: "bomb-party-play",
    hostPath: (id) => `/bomb-party/play/${id}`,
    spectatePath: (id) => `/bomb-party/play/${id}`,
    hostOptions: {},
    createBody: {},
  },
];

export function gameInfo(key: string): GameInfo | undefined {
  return GAME_CATALOG.find((g) => g.key === key);
}
