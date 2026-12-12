// get-wheel-state
// Used when a member opens/refreshes the Wheel of Fortune play page (or a
// MOD opens the host/spectator screen) — hydrates them with everything
// they're allowed to see right now: the public session state, the full
// roster (plus the team list and rosters in Team mode), the current
// round's masked phrase and turn state, and — only while the Bonus Round
// is being solved — its masked phrase too. The real phrase text for
// either round is computed server-side from
// wheel_round_secrets/wheel_bonus_secrets and never sent as-is; realtime
// broadcasts (channel `wheel-session-{id}`) handle live updates after
// this initial load.

import { jsonResponse, handleOptions, getAdminClient, requireMember, maskWheelPhrase } from "../_shared/utils.ts";
import { readPot } from "../_shared/roomPot.ts";

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json();
    const { session_id } = body;
    if (!session_id) return jsonResponse({ error: "session_id is required" }, 400);

    const admin = getAdminClient();

    const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", session_id).single();
    if (!session) return jsonResponse({ error: "Session not found" }, 404);

    const isTeamMode = session.game_mode === "team";

    const { data: roster } = await admin
      .from("wheel_participants")
      .select("user_id, seat_order, total_points, team_id, line_position, ready, abandoned_at, profiles(username, avatar_url)")
      .eq("session_id", session_id)
      .order("seat_order", { ascending: true });

    const live = (roster ?? []).filter((p) => !p.abandoned_at);
    const isPlaying = live.some((p) => p.user_id === user.id);
    const iLeft = (roster ?? []).some((p) => p.user_id === user.id && p.abandoned_at);
    const myTeamId = (roster ?? []).find((p) => p.user_id === user.id)?.team_id ?? null;

    let teams: Record<string, unknown>[] = [];
    if (isTeamMode) {
      const { data: teamRows } = await admin.from("wheel_teams").select("*").eq("session_id", session_id).order("seat_order", { ascending: true });
      teams = (teamRows ?? []).map((t) => {
        const members = (roster ?? [])
          .filter((p) => p.team_id === t.id)
          .sort((a, b) => (a.line_position ?? 0) - (b.line_position ?? 0));
        // Whose turn it is to represent the team: the stored position, or the next teammate still in the game.
        let repIndex = t.current_rep_index as number;
        for (let k = 0; k < members.length; k++) {
          const i = (t.current_rep_index + k) % members.length;
          if (!members[i].abandoned_at) {
            repIndex = members[i].line_position ?? i;
            break;
          }
        }
        return {
          id: t.id,
          name: t.name,
          seat_order: t.seat_order,
          current_rep_index: repIndex,
          total_points: t.total_points,
          members: members.map((p) => ({ user_id: p.user_id, line_position: p.line_position, abandoned_at: p.abandoned_at, profiles: p.profiles })),
        };
      });
    }

    let round: Record<string, unknown> | null = null;
    if (session.status === "live" || session.status === "tiebreaker") {
      const { data: roundRow } = await admin
        .from("wheel_rounds")
        .select("*")
        .eq("session_id", session_id)
        .order("round_index", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (roundRow) {
        let maskedPhrase = "";
        const { data: secret } = await admin.from("wheel_round_secrets").select("phrase_text").eq("round_id", roundRow.id).single();
        if (roundRow.status === "active") {
          maskedPhrase = maskWheelPhrase(secret?.phrase_text ?? "", roundRow.guessed_letters ?? []);
        } else {
          maskedPhrase = secret?.phrase_text ?? "";
        }

        round = {
          id: roundRow.id,
          round_index: roundRow.round_index,
          is_tiebreaker: roundRow.is_tiebreaker,
          category_name: roundRow.category_name,
          phrase_length: roundRow.phrase_length,
          status: roundRow.status,
          solved_by_user_id: roundRow.solved_by_user_id,
          guessed_letters: roundRow.guessed_letters,
          locked_out_user_ids: roundRow.locked_out_user_ids,
          locked_out_team_ids: roundRow.locked_out_team_ids,
          active_user_id: roundRow.active_user_id,
          active_team_id: roundRow.active_team_id,
          turn_phase: roundRow.turn_phase,
          turn_deadline_ms: roundRow.turn_deadline ? new Date(roundRow.turn_deadline).getTime() : null,
          pending_wedge: roundRow.pending_wedge,
          free_play_active: roundRow.free_play_active,
          round_scores: roundRow.round_scores,
          masked_phrase: maskedPhrase,
          ended_at_ms: roundRow.ended_at ? new Date(roundRow.ended_at).getTime() : null,
          eligible_user_ids: !isTeamMode ? live.map((p) => p.user_id).filter((id) => !roundRow.is_tiebreaker || (session.tiebreak_eligible_user_ids ?? []).includes(id)) : [],
          eligible_team_ids: isTeamMode
            ? teams
                .filter((t) => (t.members as { abandoned_at: string | null }[]).some((m) => !m.abandoned_at))
                .map((t) => t.id as string)
                .filter((id) => !roundRow.is_tiebreaker || (session.tiebreak_eligible_team_ids ?? []).includes(id))
            : [],
        };
      }
    }

    let bonusMaskedPhrase: string | null = null;
    if (session.status === "bonus_solving" || session.status === "ended") {
      const { data: bonusSecret } = await admin.from("wheel_bonus_secrets").select("phrase_text").eq("session_id", session_id).maybeSingle();
      if (bonusSecret) {
        if (session.status === "bonus_solving") {
          const allLetters = [...(session.bonus_given_letters ?? []), ...(session.bonus_chosen_consonants ?? []), session.bonus_chosen_vowel].filter(Boolean) as string[];
          bonusMaskedPhrase = maskWheelPhrase(bonusSecret.phrase_text, allLetters);
        } else if (session.bonus_solved_phrase) {
          bonusMaskedPhrase = session.bonus_solved_phrase;
        }
      }
    }

    // When the next server step is due (in server time): the countdown, a turn timer, the pause between
    // rounds, or a Bonus Round deadline. The browser's pacer calls "advance" at that moment.
    let dueMs: number | null = null;
    if (session.status === "starting" && session.countdown_ends_at) dueMs = Date.parse(session.countdown_ends_at);
    else if ((session.status === "live" || session.status === "tiebreaker") && round) {
      if (round.status === "active") dueMs = (round.turn_deadline_ms as number | null) ?? null;
      else if (round.ended_at_ms) dueMs = (round.ended_at_ms as number) + 5_000;
    } else if (session.bonus_deadline && ["bonus_category_choice", "bonus_letter_choice", "bonus_solving"].includes(session.status)) {
      dueMs = Date.parse(session.bonus_deadline);
    }

    // The table pot is public at the table; a player's own stake is theirs to see.
    const buyin: number = session.pot_buyin ?? 0;
    const potPayout = (isTeamMode ? "winner" : session.pot_payout ?? "winner") as "winner" | "top3";
    const pot = buyin > 0 ? await readPot(admin, session_id, buyin, potPayout) : null;
    let myStake: { amount: number; status: string; payout: number } | null = null;
    if (buyin > 0) {
      const { data: stake } = await admin
        .from("game_pot_stakes")
        .select("amount, status, payout")
        .eq("session_id", session_id)
        .eq("user_id", user.id)
        .maybeSingle();
      myStake = stake ?? null;
    }

    return jsonResponse({
      session: {
        id: session.id,
        status: session.status,
        host_id: session.host_id,
        end_reason: session.end_reason,
        countdown_ends_at: session.countdown_ends_at,
        game_mode: session.game_mode,
        current_round_index: session.current_round_index,
        winner_user_id: session.winner_user_id,
        winner_team_id: session.winner_team_id,
        bonus_category_choices: session.bonus_category_choices,
        bonus_category_id: session.bonus_category_id,
        bonus_category_name: session.bonus_category_name,
        bonus_given_letters: session.bonus_given_letters,
        bonus_chosen_consonants: session.bonus_chosen_consonants,
        bonus_chosen_vowel: session.bonus_chosen_vowel,
        bonus_deadline_ms: session.bonus_deadline ? new Date(session.bonus_deadline).getTime() : null,
        bonus_won: session.bonus_won,
        bonus_points_awarded: session.bonus_points_awarded,
        bonus_solved_phrase: session.bonus_solved_phrase,
        bonus_masked_phrase: bonusMaskedPhrase,
        state_version: session.state_version,
        ended_at: session.ended_at ?? null,
        pot_buyin: buyin,
        pot_payout: potPayout,
        next_session_id: session.next_session_id ?? null,
      },
      pot,
      my_stake: myStake,
      roster: roster ?? [],
      teams,
      my_team_id: myTeamId,
      round,
      is_playing: isPlaying,
      i_left: iLeft,
      due_ms: dueMs,
      server_now_ms: Date.now(),
    });
  } catch (err) {
    console.error("get-wheel-state crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});
