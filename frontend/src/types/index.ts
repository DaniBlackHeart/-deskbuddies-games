// Shared types mirroring the Supabase Postgres schema.
// Keep in sync with supabase/migrations/0001_init.sql

export type Profile = {
  id: string; // auth.users.id
  discord_id: string;
  username: string;
  avatar_url: string | null;
  is_member: boolean;
  is_mod: boolean;
  is_admin?: boolean; // holds the Admin Discord role (0068); Admin includes everything a Mod can do
  // When Discord last confirmed this person is in the server (see
  // 0026_membership_trust_expiry.sql). Stored membership is only trusted
  // for a limited time after this.
  membership_verified_at: string | null;
  created_at: string;
};

export type QuestionType = "multiple_choice" | "typed";

export type QuestionSet = {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  created_at: string;
  archived_at: string | null;
  question_count?: number;
};

export type Question = {
  id: string;
  question_set_id: string;
  order_index: number;
  type: QuestionType;
  prompt: string;
  choices: string[] | null; // multiple_choice only
  correct_choice: number | null; // index into choices, multiple_choice only
  accepted_answers: string[] | null; // typed only
  points: number;
  penalty_points: number | null; // deduction if wrong; null = half of points, rounded
  time_limit_seconds: number;
  archived_at: string | null;
};

// A question snapshotted into one specific session at create_session time
// (see 0025_trivia_mixed_sessions.sql / pickTriviaSessionQuestions) — the
// MOD-facing shape used by HostSessionPage, distinct from `Question`
// (which belongs to a `question_sets` row and can be edited/archived by a
// MOD independently of any session that already snapshotted it).
export type TriviaSessionQuestion = {
  id: string;
  session_id: string;
  order_index: number;
  source_question_id: string | null;
  type: QuestionType;
  prompt: string;
  choices: string[] | null;
  correct_choice: number | null;
  accepted_answers: string[] | null;
  points: number;
  penalty_points: number | null;
  time_limit_seconds: number;
  created_at: string;
};

// Public-safe question shape sent to players during a live question —
// NEVER includes correct_choice or accepted_answers.
export type PublicQuestion = {
  id: string;
  type: QuestionType;
  prompt: string;
  choices: string[] | null;
  points: number;
  penalty_points: number; // always resolved (never null) — the actual deduction if wrong
  time_limit_seconds: number;
  order_index: number;
  total_questions: number;
};

export type SessionStatus = "draft" | "lobby" | "starting" | "live" | "grading" | "ended";
export type SessionMode = "chill" | "hard";

export type TriviaSession = {
  id: string;
  // null = a "mixed" session (random questions from every set); non-null =
  // started from this one specific set. See 0025_trivia_mixed_sessions.sql.
  question_set_id: string | null;
  host_id: string;
  status: SessionStatus;
  mode: SessionMode;
  spectator_id: string | null;
  current_question_index: number;
  current_question_started_at: string | null;
  join_code: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  /** True for games the server runs (no host). Older host-run games are all over. */
  server_run?: boolean;
  min_players?: number;
  countdown_ends_at?: string | null;
  reveal_ends_at?: string | null;
  last_activity_at?: string;
};

export type Answer = {
  id: string;
  session_id: string;
  question_id: string;
  user_id: string;
  choice_index: number | null;
  answer_text: string | null;
  is_correct: boolean | null; // null = pending manual grade
  points_awarded: number;
  response_ms: number;
  graded_by: string | null;
  created_at: string;
};

export type LeaderboardEntry = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  total_points: number;
  rank: number;
};

// --- Realtime broadcast payload shapes (trivia-session-{id} channel) ---

/** What one player did on a closed Trivia question (sent with the reveal). */
export type TriviaQuestionResult = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  outcome: "correct" | "wrong" | "none" | "pending";
  points: number;
  total_points: number;
  rank: number;
};

/** Final standings row: the leaderboard plus how many questions the player got right. */
export type TriviaStanding = LeaderboardEntry & { correct: number };

/** The table pot as the server reports it. */
export type RoomPot = {
  buyin: number;
  payout: "winner" | "top3";
  total: number;
  paid_out: { user_id: string; amount: number }[];
  settled: boolean;
  refunded: boolean;
};

export type SessionEvent =
  | { type: "lobby_update"; started: boolean }
  | { type: "countdown_started"; ends_at_ms: number }
  | { type: "question_started"; question: PublicQuestion; deadline_ms: number }
  | {
      type: "question_ended";
      question_id: string;
      correct_choice: number | null;
      accepted_answers: string[] | null;
      leaderboard: LeaderboardEntry[];
      results?: TriviaQuestionResult[];
      pending_manual_grades: number;
      /** Server time (ms) when the next question starts. Absent on older games. */
      reveal_ends_ms?: number;
    }
  | { type: "leaderboard_update"; leaderboard: LeaderboardEntry[] }
  | {
      type: "session_ended";
      leaderboard: LeaderboardEntry[];
      standings?: TriviaStanding[];
      completed: boolean;
      total_questions?: number;
      pot?: RoomPot;
    }
  | {
      type: "answer_graded";
      user_id: string;
      question_id: string;
      is_correct: boolean;
      points_awarded: number;
    };

// =========================================================
// Family Feud
// Keep in sync with supabase/migrations/0007_feud_game.sql
// =========================================================

export type FeudAnswer = { text: string; points: number; alt_answers?: string[] };

export type FeudSet = {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  created_at: string;
  round_count?: number;
  fastmoney_count?: number;
};

export type FeudRoundQuestion = {
  id: string;
  feud_set_id: string;
  order_index: number;
  prompt: string;
  answers: FeudAnswer[];
  is_tiebreaker: boolean;
};

export type FeudFastMoneyQuestion = {
  id: string;
  feud_set_id: string;
  order_index: number; // 0-4
  prompt: string;
  answers: FeudAnswer[];
};

export type Team = "A" | "B";

export type FeudSessionStatus =
  | "lobby"
  | "starting"
  | "live"
  | "main_ended"
  | "tiebreaker"
  | "fastmoney_pick"
  | "fastmoney_setup"
  | "fastmoney_p1"
  | "fastmoney_p1_reveal"
  | "fastmoney_p2"
  | "fastmoney_p2_reveal"
  | "fastmoney_reveal"
  | "ended";

export type FeudSession = {
  id: string;
  feud_set_id: string;
  host_id: string;
  status: FeudSessionStatus;
  team_a_name: string;
  team_b_name: string;
  team_a_score: number;
  team_b_score: number;
  current_round_index: number;
  fastmoney_team: Team | null;
  fastmoney_player1_id: string | null;
  fastmoney_player2_id: string | null;
  fastmoney_total_points: number;
  fastmoney_revealed_indices: number[];
  spectator_id: string | null;
  join_code: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  // Server-run games (migration 0118)
  server_run?: boolean;
  min_players?: number;
  countdown_ends_at?: string | null;
  // Room kit (migration 0121)
  pot_buyin?: number;
  next_session_id?: string | null;
};

export type FeudParticipant = {
  user_id: string;
  line_position: number;
  team?: Team;
  ready?: boolean;
  abandoned_at?: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

export type FeudRoundStatus = "faceoff" | "faceoff_decision" | "board" | "steal" | "lost_reveal" | "reveal" | "complete";

// Public-safe board slot — text/points only present once revealed.
export type PublicBoardSlot = { revealed: false } | { revealed: true; text: string; points: number };

export type PublicFeudRound = {
  round_index: number;
  status: FeudRoundStatus;
  prompt: string;
  board: PublicBoardSlot[];
  total_answers: number;
  pair_index: number;
  face_off_active_a_user_id: string | null;
  face_off_active_b_user_id: string | null;
  face_off_buzz_user_id: string | null;
  face_off_singleton_user_id: string | null;
  face_off_provisional_user_id: string | null;
  face_off_provisional_text: string | null;
  face_off_provisional_points: number | null;
  face_off_deadline_ms: number | null;
  buzz_deadline_ms?: number | null;
  reveal_next_ms?: number | null;
  next_round_ms?: number | null;
  steal_captain_user_id?: string | null;
  face_off_decision_user_id: string | null;
  controlling_team: Team | null;
  opposing_team: Team | null;
  current_turn_user_id: string | null;
  current_turn_deadline_ms: number | null;
  strikes: number;
  points_pot: number;
  reveal_count: number;
  outcome: "cleared" | "stolen" | "defended" | "lost_no_control" | null;
  awarded_to_team: Team | null;
};

// --- Realtime broadcast payload shapes (feud-session-{id} channel) ---

export type FeudSessionEvent =
  | { type: "game_started" }
  | { type: "round_started"; round_index: number; prompt: string; answer_count: number; active_a: { user_id: string; username: string }; active_b: { user_id: string; username: string } }
  | { type: "buzz_locked"; winner_user_id: string; deadline_ms: number }
  | { type: "faceoff_correct"; user_id: string; team: Team; index: number; text: string; points: number; kept_by_default?: boolean }
  | { type: "tiebreaker_started" }
  | { type: "faceoff_rebuttal_open"; user_id: string; team: Team; index: number; text: string; points: number; next_user_id: string; deadline_ms: number }
  | { type: "faceoff_miss"; missed_user_id: string; next_user_id: string; deadline_ms: number; timed_out: boolean }
  | { type: "faceoff_next_pair"; pair_index: number; active_a: { user_id: string; username: string }; active_b: { user_id: string; username: string } }
  | { type: "faceoff_all_missed"; timed_out: boolean }
  | { type: "board_started"; controlling_team: Team; current_turn_user_id: string; deadline_ms: number }
  | { type: "board_correct"; index: number; text: string; points: number; points_pot: number; next_turn_user_id: string; deadline_ms: number }
  | { type: "board_strike"; strikes: number; next_turn_user_id: string; deadline_ms: number; timed_out: boolean }
  | { type: "board_cleared"; index: number; text: string; points: number; points_pot: number; awarded_to_team: Team }
  | { type: "steal_started"; opposing_team: Team; points_pot: number; deadline_ms: number; timed_out: boolean }
  | { type: "round_complete"; outcome: "stolen" | "defended"; awarded_to_team: Team; points_pot: number; full_board: { text: string; points: number }[]; timed_out: boolean }
  | { type: "lost_reveal_answer"; index: number; text: string; points: number; revealed_count: number; total: number; done: boolean }
  | { type: "main_game_ended"; team_a_score: number; team_b_score: number }
  | { type: "fastmoney_setup"; team: Team; player1: { user_id: string; username: string }; player2: { user_id: string; username: string } }
  | { type: "fastmoney_player_started"; player_slot: 1 | 2; deadline_ms: number }
  | { type: "fastmoney_reveal_ready" }
  | {
      type: "fastmoney_answer_revealed";
      question_index: number;
      prompt: string;
      player1_answer: string | null;
      player1_points: number;
      player2_answer: string | null;
      player2_points: number;
      round_points: number;
      running_total: number;
      revealed_count: number;
    }
  | { type: "session_ended"; team_a_score: number; team_b_score: number; fastmoney_team: Team | null; fastmoney_total_points: number; won_grand_prize: boolean | null; completed: boolean };

// =========================================================
// UNO
// Keep in sync with supabase/migrations/0011_uno.sql
// =========================================================

export type UnoColor = "red" | "yellow" | "green" | "blue";
export type UnoCardValue = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "skip" | "reverse" | "draw2" | "wild" | "wild4";
export type UnoCard = { color: UnoColor | "wild"; value: UnoCardValue };

export type UnoSessionStatus = "lobby" | "starting" | "live" | "ended";
export type UnoPendingDrawType = "draw_two" | "draw_four" | null;

// Shape returned by get-uno-state — NOT the raw table row (the raw
// uno_sessions row has no draw_pile/discard_pile at all; those live in
// uno_deck_state, which the frontend never queries directly — see
// 0011_uno.sql for why).
export type UnoSessionPublic = {
  host_id: string;
  id: string;
  status: UnoSessionStatus;
  direction: 1 | -1;
  current_turn_user_id: string | null;
  current_color: UnoColor | null;
  drawn_this_turn: boolean;
  discard_top: UnoCard | null;
  draw_pile_count: number;
  pending_draw: number;
  pending_draw_type: UnoPendingDrawType;
  pending_draw_from_user_id: string | null;
  state_version: number;
  winner_id: string | null;
  // Server-run games (migration 0086)
  end_reason?: string | null;
  server_run?: boolean;
  min_players?: number;
  countdown_ends_at?: string | null;
  turn_deadline?: string | null;
  // Room kit (migration 0120)
  ended_at?: string | null;
  pot_buyin?: number;
  pot_payout?: "winner" | "top3";
  next_session_id?: string | null;
};

export type UnoParticipant = {
  user_id: string;
  seat_order: number;
  hand_count: number;
  has_called_uno: boolean;
  finished_at: string | null;
  finish_rank: number | null;
  ready?: boolean;
  abandoned_at?: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

// --- Realtime broadcast payload shapes (uno-session-{id} channel) ---

export type UnoSessionEvent =
  | { type: "game_started"; starter: UnoCard; current_turn_user_id: string }
  | {
      type: "card_played";
      user_id: string;
      card: UnoCard;
      jump_in: boolean;
      effect: UnoCardValue;
      next_turn_user_id: string;
      current_color: UnoColor;
      pending_draw: number;
      pending_draw_type: UnoPendingDrawType;
      hand_count: number;
      called_uno: boolean;
    }
  | { type: "card_drawn"; user_id: string; count: number; forced: false; next_turn_user_id: string }
  | { type: "forced_draw"; user_id: string; count: number; forced: true; next_turn_user_id: string }
  | { type: "turn_passed"; user_id: string; next_turn_user_id: string }
  | { type: "uno_caught"; caught_user_id: string; caught_by_user_id: string; penalty: number }
  | { type: "challenge_resolved"; success: boolean; accused_user_id: string; penalty_to: string; penalty: number }
  | { type: "game_ended"; winner_user_id: string; card?: UnoCard; walkover?: boolean }
  | { type: "turn_timeout"; user_id: string; count: number; next_turn_user_id: string; missed_turns: number }
  | { type: "player_left"; user_id: string; why: "left" | "dropped" | "missed"; next_turn_user_id: string | null }
  | { type: "session_ended" };

// =========================================================
// Impostor WHO?
// Keep in sync with supabase/migrations/0012_impostor.sql
// =========================================================

export type ImpostorSessionStatus = "lobby" | "starting" | "clue_giving" | "voting" | "ended";
export type ImpostorWinner = "crew" | "impostor";

export type ImpostorCategory = {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  created_at: string;
  archived_at: string | null;
  word_count?: number;
};

export type ImpostorWord = {
  id: string;
  category_id: string;
  word: string;
  clue: string | null;
  created_at: string;
  archived_at: string | null;
};

// Final tally for a resolved vote round — every candidate's vote share,
// shown as a percentage in the UI (count / total_votes). Broadcast live on
// every resolution (including an inconclusive one, so players can see how
// close it was even when the game moves on to round-set 2); ALSO persisted
// on the session as `final_vote_tally` for a terminal (crew_win/
// impostor_win) resolution specifically, so it's still visible after a
// refresh — see 0014_impostor_vote_tally.sql.
export type ImpostorVoteTally = { user_id: string; count: number };
export type ImpostorFinalVoteTally = {
  vote_round: 1 | 2;
  tally: ImpostorVoteTally[];
  total_votes: number;
  accused_user_id: string | null;
};

// Shape returned by get-impostor-state — NOT the raw table row. Mirrors
// get-uno-state: the raw impostor_sessions row is actually safe to read
// directly (revealed_* stay null until a real outcome), but this shape is
// what every page actually renders against.
export type ImpostorSessionPublic = {
  id: string;
  status: ImpostorSessionStatus;
  category_name: string;
  round_number: number;
  turn_index: number;
  round_set_starter_user_id: string | null;
  current_turn_user_id: string | null;
  clue_deadline_ms: number | null;
  vote_round: 1 | 2 | null;
  vote_deadline_ms: number | null;
  winner: ImpostorWinner | null;
  completed: boolean;
  revealed_impostor_user_id: string | null;
  revealed_secret_word: string | null;
  final_vote_tally: ImpostorFinalVoteTally | null;
  state_version: number;
  // Server-run games (migration 0087)
  end_reason?: string | null;
  server_run?: boolean;
  min_players?: number;
  countdown_ends_at?: string | null;
  // Room kit (migration 0122)
  ended_at?: string | null;
  pot_buyin?: number;
  next_session_id?: string | null;
};

export type ImpostorParticipant = {
  user_id: string;
  seat_order: number;
  ready?: boolean;
  abandoned_at?: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

// A player's own card — never anyone else's (impostor_cards RLS is "read
// own row only"). `word` is null for the impostor; `clue` is only ever set
// for the impostor's row (their word-specific clue, or the category name
// as a fallback if the word has none — resolved server-side at start_game).
export type ImpostorCard = {
  is_impostor: boolean;
  word: string | null;
  category_name: string;
  clue: string | null;
};

// One entry on the public clue board.
export type ImpostorClue = {
  round_number: number;
  user_id: string;
  clue_text: string;
  timed_out: boolean;
};

// --- Realtime broadcast payload shapes (impostor-session-{id} channel) ---

export type ImpostorSessionEvent =
  | { type: "game_started"; round_number: 1; starter_user_id: string; category_name: string }
  | {
      type: "clue_submitted";
      round_number: number;
      user_id: string;
      clue_text: string;
      timed_out: boolean;
      next_turn_user_id: string | null; // null when this clue completed round 2 of a set (voting starts next)
      clue_deadline_ms: number | null;
    }
  | { type: "voting_started"; vote_round: 1 | 2; deadline_ms: number }
  | { type: "vote_cast"; voted_count: number; total_count: number } // never includes who voted for whom
  | {
      type: "vote_resolved";
      vote_round: 1 | 2;
      tally: ImpostorVoteTally[];
      total_votes: number;
      accused_user_id: string | null; // null if the vote was a tie/no plurality
      outcome: "continue" | "crew_win" | "impostor_win";
    }
  | { type: "next_round_set_started"; round_number: 3; starter_user_id: string }
  | { type: "game_ended"; winner: ImpostorWinner; impostor_user_id: string; secret_word: string; reason?: string }
  | { type: "player_left"; user_id: string; why: "left" | "dropped" }
  | { type: "session_ended"; reason?: string };

// =========================================================
// Wheel of Fortune
// Keep in sync with supabase/migrations/0017_wheel_of_fortune.sql
// =========================================================

export type WheelCategory = {
  id: string;
  name: string;
  pool: "preliminary" | "bonus";
  description: string | null;
  created_by: string;
  created_at: string;
  archived_at: string | null;
  phrase_count?: number;
};

export type WheelPhrase = {
  id: string;
  category_id: string;
  phrase: string;
  created_at: string;
  archived_at: string | null;
};

export type WheelSessionStatus = "lobby" | "starting" | "live" | "tiebreaker" | "bonus_category_choice" | "bonus_letter_choice" | "bonus_solving" | "ended";
export type WheelGameMode = "solo" | "team";
export type WheelTurnPhase = "buzz_open" | "awaiting_action" | "awaiting_consonant" | "awaiting_mystery_choice" | "awaiting_solve_guess";
export type WheelRoundStatus = "active" | "solved" | "revealed";

export type WheelWedge =
  | { type: "points"; value: number; calls_remaining?: number }
  | { type: "bankrupt" }
  | { type: "lose_turn" }
  | { type: "free_play"; value: number; calls_remaining?: number }
  | { type: "wild_card"; value: number; calls_remaining?: number }
  | { type: "mystery" };

export type WheelCategoryChoice = { id: string; name: string };

// Shape returned by get-wheel-state — session.status governs which
// bonus_* fields are meaningful; they stay null/empty until that phase.
export type WheelSessionPublic = {
  id: string;
  status: WheelSessionStatus;
  game_mode: WheelGameMode;
  current_round_index: number;
  winner_user_id: string | null;
  winner_team_id: string | null;
  bonus_category_choices: WheelCategoryChoice[] | null;
  bonus_category_id: string | null;
  bonus_category_name: string | null;
  bonus_given_letters: string[];
  bonus_chosen_consonants: string[];
  bonus_chosen_vowel: string | null;
  bonus_deadline_ms: number | null;
  bonus_won: boolean | null;
  bonus_points_awarded: number | null;
  bonus_solved_phrase: string | null;
  bonus_masked_phrase: string | null;
  state_version: number;
  host_id?: string;
  end_reason?: string | null;
  countdown_ends_at?: string | null;
  // Room kit (migration 0123)
  ended_at?: string | null;
  pot_buyin?: number;
  pot_payout?: "winner" | "top3";
  next_session_id?: string | null;
};

export type WheelParticipant = {
  user_id: string;
  seat_order: number;
  total_points: number;
  team_id: string | null;
  line_position: number | null;
  ready?: boolean;
  abandoned_at?: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

// A team in a Team mode session — current_rep_index is which line_position
// within the team is up next to actually act (see wheel-play's
// advanceTeamRepAndGetNext for how it advances).
export type WheelTeam = {
  id: string;
  name: string;
  seat_order: number;
  current_rep_index: number;
  total_points: number;
  members: { user_id: string; line_position: number; abandoned_at?: string | null; profiles: { username: string; avatar_url: string | null } | null }[];
};

// The current round, as returned by get-wheel-state — masked_phrase is
// computed server-side and never includes unrevealed letters.
export type WheelRoundPublic = {
  id: string;
  round_index: number;
  is_tiebreaker: boolean;
  category_name: string;
  phrase_length: number;
  status: WheelRoundStatus;
  solved_by_user_id: string | null;
  guessed_letters: string[];
  locked_out_user_ids: string[];
  locked_out_team_ids: string[];
  active_user_id: string | null;
  active_team_id: string | null;
  turn_phase: WheelTurnPhase;
  turn_deadline_ms: number | null;
  pending_wedge: WheelWedge | null;
  free_play_active: boolean;
  round_scores: Record<string, number>;
  masked_phrase: string;
  eligible_user_ids: string[];
  eligible_team_ids: string[];
  ended_at_ms?: number | null;
};

// --- Realtime broadcast payload shapes (wheel-session-{id} channel) ---


export type WheelSessionEvent =
  | { type: "game_started"; round_index: 0 }
  | { type: "round_started"; round_index: number; is_tiebreaker: boolean; category_name: string; masked_phrase: string; buzz_deadline_ms: number }
  | { type: "tiebreaker_started"; eligible_user_ids?: string[]; eligible_team_ids?: string[] }
  | { type: "buzz_won"; user_id: string; deadline_ms: number }
  | { type: "spin_result"; user_id: string; wedge: WheelWedge; deadline_ms?: number }
  | { type: "mystery_resolved"; user_id: string; choice: "take" | "risk"; outcome: "face_value" | "big_win" | "bankrupt"; value?: number; deadline_ms?: number }
  | { type: "vowel_bought"; user_id: string; letter: string; occurrences: number; masked_phrase: string; cost: number; deadline_ms?: number }
  | { type: "consonant_called"; user_id: string; letter: string; hit: boolean; occurrences: number; value: number; masked_phrase: string }
  | { type: "extra_call_available"; user_id: string; deadline_ms: number }
  | { type: "free_play_saved"; user_id: string }
  | { type: "turn_timed_out"; user_id: string }
  | { type: "solve_attempt_started"; user_id: string; deadline_ms: number }
  | { type: "solve_missed"; user_id: string; timed_out: boolean }
  | { type: "turn_ended"; ending_user_id: string; locked_out_user_ids?: string[]; locked_out_team_ids?: string[]; buzz_deadline_ms: number }
  | { type: "turn_passed"; from_user_id: string; to_user_id: string }
  | { type: "round_ended"; round_index: number; solved: boolean; solved_by_user_id?: string; points_won?: number; revealed_phrase: string }
  | { type: "bonus_setup"; winner_user_id: string; winner_team_id: string | null; choices: WheelCategoryChoice[] }
  | { type: "bonus_category_chosen"; category_name: string; given_letters: string[]; phrase_length: number }
  | { type: "bonus_board_revealed"; masked_phrase: string; deadline_ms: number }
  | { type: "bonus_resolved"; won: boolean; prize_points: number; phrase: string; timed_out: boolean }
  | { type: "session_ended" };

// =========================================================
// "Type What You See" (internal code: rebus)
// Keep in sync with supabase/migrations/0021_rebus_game.sql
// =========================================================

export type RebusPuzzleType =
  | "phonetic"
  | "split"
  | "numbers_letters"
  | "visual"
  | "missing_letters"
  | "repeated"
  | "homophone";

export type RebusRound = "warmup" | "round2" | "round3" | "final";

export type RebusSet = {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  created_at: string;
  archived_at: string | null;
  puzzle_count?: number;
  sprint_puzzle_count?: number;
};

export type RebusPuzzle = {
  id: string;
  rebus_set_id: string;
  order_index: number;
  round: RebusRound;
  puzzle_type: RebusPuzzleType;
  display_text: string;
  answer_text: string;
  accepted_answers: string[];
  points: number;
  time_limit_seconds: number;
  archived_at: string | null;
};

// No archived_at — always hard-deletable, see 0021_rebus_game.sql.
export type RebusSprintPuzzle = {
  id: string;
  rebus_set_id: string;
  order_index: number;
  display_text: string;
  answer_text: string;
  accepted_answers: string[];
};

// One session's own immutable snapshot of a puzzle, copied in at
// create_session by pickRebusSessionPuzzles — see
// 0023_rebus_mixed_sessions.sql. MOD-only read access (this shape
// carries answer_text/accepted_answers pre-reveal); used by
// HostRebusSessionPage in place of RebusPuzzle now that a session no
// longer belongs to one specific set.
export type RebusSessionPuzzle = {
  id: string;
  session_id: string;
  round: RebusRound;
  order_index: number;
  source_puzzle_id: string | null;
  puzzle_type: RebusPuzzleType;
  display_text: string;
  answer_text: string;
  accepted_answers: string[];
  points: number;
  time_limit_seconds: number;
};

// Public-safe puzzle shape sent to players during rounds 1-3 — NEVER
// includes answer_text/accepted_answers before the reveal.
export type PublicRebusPuzzle = {
  id: string;
  round: RebusRound;
  puzzle_type: RebusPuzzleType;
  display_text: string;
  points: number;
  penalty_points: number; // always resolved (never null) — the actual deduction if wrong, Hard mode only
  time_limit_seconds: number;
  order_index: number;
  total_puzzles: number;
};

export type RebusSessionStatus =
  | "lobby"
  | "starting"
  | "live"
  | "reveal"
  | "round_ended"
  | "sprint_setup"
  | "sprint_p1"
  | "sprint_p2"
  | "sprint_done"
  | "final_live"
  | "final_reveal"
  | "ended";

export type RebusGameMode = "solo" | "team";

export type RebusSession = {
  id: string;
  host_id: string;
  status: RebusSessionStatus;
  mode: SessionMode; // chill/hard — same semantics as Trivia
  game_mode: RebusGameMode;
  current_puzzle_index: number;
  puzzle_started_at: string | null; // reused for the Final Round puzzle too
  sprint_player1_id: string | null;
  sprint_player2_id: string | null;
  sprint_p1_deadline: string | null;
  sprint_p2_deadline: string | null;
  sprint_p1_index: number;
  sprint_p2_index: number;
  sprint_p1_points: number;
  sprint_p2_points: number;
  final_player_id: string | null;
  final_puzzle_id: string | null;
  spectator_id: string | null;
  completed: boolean;
  server_run: boolean;
  min_players: number;
  countdown_ends_at: string | null;
  next_step_at: string | null;
  end_reason: string | null;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  // Room kit (migration 0124)
  pot_buyin?: number;
  pot_payout?: "winner" | "top3";
  next_session_id?: string | null;
};

export type RebusTeam = {
  id: string;
  session_id: string;
  name: string;
  created_at: string;
  members?: { user_id: string; profiles: { username: string; avatar_url: string | null } | null }[];
};

export type RebusParticipant = {
  user_id: string;
  team_id: string | null;
  ready?: boolean;
  abandoned_at?: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

export type RebusLeaderboardEntry = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  team_id: string | null;
  total_points: number;
  rank: number;
};

export type RebusTeamLeaderboardEntry = {
  team_id: string;
  name: string;
  total_points: number;
  rank: number;
};

// --- Realtime broadcast payload shapes (rebus-session-{id} channel) ---

// One player's outcome on one puzzle, shown on the "Puzzle N results" card once the answer is revealed.
export type RebusPuzzleResult = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  outcome: "correct" | "wrong" | "none";
  speed_rank: number | null;
  points: number;
};

export type RebusSessionEvent =
  | { type: "lobby_update"; started: boolean }
  | { type: "countdown_started"; ends_at_ms: number }
  | {
      type: "player_left";
      user_id: string;
      why: "left" | "dropped";
      leaderboard: RebusLeaderboardEntry[];
      team_leaderboard: RebusTeamLeaderboardEntry[] | null;
    }
  | { type: "puzzle_started"; puzzle: PublicRebusPuzzle; deadline_ms: number }
  | {
      type: "puzzle_ended";
      puzzle_id: string;
      results?: RebusPuzzleResult[];
      answer_text: string | null;
      accepted_answers: string[];
      leaderboard: RebusLeaderboardEntry[];
      team_leaderboard: RebusTeamLeaderboardEntry[] | null;
      next_step_ms: number;
    }
  | { type: "round_ended"; leaderboard: RebusLeaderboardEntry[]; team_leaderboard: RebusTeamLeaderboardEntry[] | null; next_step_ms: number }
  | {
      type: "sprint_setup";
      player1: { user_id: string; username: string } | null;
      player2: { user_id: string; username: string } | null;
      next_slot: 1 | 2;
      next_step_ms: number;
      p1_points?: number;
    }
  | { type: "sprint_player_started"; player_slot: 1 | 2; deadline_ms: number }
  | { type: "sprint_progress"; player_slot: 1 | 2; points: number; attempted: number }
  | { type: "sprint_done"; p1_points: number; p2_points: number; next_step_ms: number }
  | {
      type: "final_started";
      finalist: { user_id: string; username: string };
      puzzle: { id: string; display_text: string; points: number; time_limit_seconds: number };
      deadline_ms: number;
    }
  | {
      type: "final_ended";
      answer_text: string | null;
      accepted_answers: string[];
      finalist_result: { is_correct: boolean; points_awarded: number; answer_text: string } | null;
      leaderboard: RebusLeaderboardEntry[];
      team_leaderboard: RebusTeamLeaderboardEntry[] | null;
      next_step_ms: number;
    }
  | {
      type: "session_ended";
      leaderboard: RebusLeaderboardEntry[];
      team_leaderboard: RebusTeamLeaderboardEntry[] | null;
      completed: boolean;
      reason?: string;
    };

// --- In Between (in-between-session-{id} channel; state from get-in-between-state) ---

export type InBetweenSuit = "tabby" | "key" | "pencil" | "book";
/** rank 2 to 14 (11 Jack, 12 Queen, 13 King, 14 Ace; ace is high). */
export type InBetweenCard = { rank: number; suit: InBetweenSuit };
export type InBetweenStatus = "lobby" | "starting" | "live" | "ended";

export type InBetweenSessionPublic = {
  id: string;
  status: InBetweenStatus;
  round_no: number;
  phase: "deciding" | "calling" | "reveal" | null;
  phase_deadline: string | null;
  fold_off: boolean;
  bet_cap: number;
  bet_amount: number;
  quiet_rounds: number;
  state_version: number;
  winner_id: string | null;
  end_reason: string | null;
  server_run: boolean;
  min_players: number;
  countdown_ends_at: string | null;
  ended_at: string | null;
  host_id: string;
  pot_buyin: number;
  pot_payout: "winner" | "top3";
  next_session_id: string | null;
};

export type InBetweenParticipant = {
  user_id: string;
  seat_order: number;
  ready: boolean;
  decided: boolean;
  out_round: number | null;
  round_bet: number;
  finish_rank: number | null;
  abandoned_at: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

/** One row of a settled round. A folder only ever appears as "safe" (their cards are never shown). */
export type InBetweenRoundEntry =
  | { user_id: string; choice: "fold"; outcome: "safe"; bet?: number }
  | { user_id: string; choice: "deal"; cards: [InBetweenCard, InBetweenCard]; third: InBetweenCard; outcome: "win" | "lose"; bet?: number };

export type InBetweenRound = { round_no: number; results: InBetweenRoundEntry[]; winners: number };

export type InBetweenMyHand = {
  round_no: number;
  cards: [InBetweenCard, InBetweenCard];
  choice: "deal" | "fold" | "raise" | null;
  bet: number;
  redeals: number;
};

// --- Bomb Party (bomb-party-session-{id} channel; state from get-bomb-party-state) ---

export type BombPartyStatus = "lobby" | "starting" | "live" | "ended";

export type BombPartySessionPublic = {
  id: string;
  status: BombPartyStatus;
  bomb_no: number;
  turn_no: number;
  phase: "turn" | "boom" | null;
  holder_id: string | null;
  prompt: string | null;
  phase_deadline: string | null;
  state_version: number;
  winner_id: string | null;
  end_reason: string | null;
  server_run: boolean;
  min_players: number;
  countdown_ends_at: string | null;
  ended_at: string | null;
  host_id: string;
  pot_buyin: number;
  pot_payout: "winner" | "top3";
  next_session_id: string | null;
};

export type BombPartyParticipant = {
  user_id: string;
  seat_order: number;
  ready: boolean;
  lives: number;
  /** Checklist letters done so far, alphabetical (a-z without q, x, z). */
  letters: string;
  out_bomb: number | null;
  finish_rank: number | null;
  abandoned_at: string | null;
  last_word: string | null;
  last_prompt: string | null;
  profiles: { username: string; avatar_url: string | null } | null;
};

/** One line of the public round log: a word that was accepted, or the bomb exploding on that player. */
export type BombPartyTurn = {
  turn_no: number;
  bomb_no: number;
  user_id: string;
  prompt: string;
  word: string | null;
  result: "word" | "boom";
};
