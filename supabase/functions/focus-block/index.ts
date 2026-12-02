// focus-block
// Debbie's Desk Time Focus Blocks. Actions:
//   { action: "status" }                                   -> where the caller's block stands
//   { action: "start", minutes, activity, goal? }          -> begin a block
//   { action: "hold" } / { action: "resume" }              -> pause / unpause the clock
//   { action: "finish" }                                   -> the browser's timer hit zero: ask the server whether it did
//   { action: "confirm" }                                  -> "I'm still here": pays a block whose timer ended
//   { action: "cancel" }                                   -> cancel a live block (earns nothing, costs nothing)
//
// Life of a block (Desk Time canvas, 26 Nov 2026):
//   running -> (timer ends) awaiting_confirm -> (tap within 1 hour) completed, paid once
//                                            -> (no tap within 1 hour) abandoned, no reward
//   running, on hold for more than 1 hour    -> abandoned, no reward
//   cancel                                   -> stopped_early, no reward
//   "Just a timer" activities (game, timer) skip the confirmation and never earn.
// Nothing runs on a schedule: the 1-hour rules are worked out from server time the next time
// the member (or any tab of theirs) asks, so a closed laptop costs nothing and nothing hangs.
//
// The browser never says what time it is or that a block is finished. The clock
// is worked out here from started_at, the time spent on hold and now(). A block
// completes only when that server clock reaches its length. The completion
// reward is asked of grant_reward() with the source key "focus:<block id>", so
// it can only pay once however many times this runs. Amounts, daily caps and
// the on/off switch live in the database. A reward failure never loses the block.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";
import { LENGTHS, ACTIVITIES, MAX_GOAL_LENGTH, NO_REWARD_ACTIVITIES, GRACE_MS } from "../_shared/focusBlock.ts";

type Admin = ReturnType<typeof getAdminClient>;

type RewardResult = { status: string; xp: number; deskbits: number; payout?: string };

type Block = {
  id: string;
  user_id: string;
  activity: string;
  minutes: number;
  goal: string | null;
  status: "running" | "awaiting_confirm" | "completed" | "stopped_early" | "abandoned";
  started_at: string;
  held_at: string | null;
  held_ms: number;
  timer_ended_at: string | null;
  ended_at: string | null;
  community_day: string | null;
  reward: RewardResult | null;
};

const COLS = "id,user_id,activity,minutes,goal,status,started_at,held_at,held_ms,timer_ended_at,ended_at,community_day,reward";

const earns = (activity: string) => !(NO_REWARD_ACTIVITIES as readonly string[]).includes(activity);

/** Milliseconds of the block that have actually counted (time on hold excluded). */
function elapsedMs(b: Block, nowMs: number): number {
  const reference = b.held_at ? Date.parse(b.held_at) : nowMs;
  return Math.max(0, reference - Date.parse(b.started_at) - Number(b.held_ms));
}

function view(b: Block, nowMs: number) {
  const waiting = b.status === "awaiting_confirm";
  return {
    id: b.id,
    activity: b.activity,
    minutes: b.minutes,
    goal: b.goal,
    held: b.held_at !== null,
    phase: waiting ? "awaiting_confirm" : b.held_at ? "held" : "running",
    earns: earns(b.activity),
    remaining_ms: waiting ? 0 : Math.max(0, b.minutes * 60_000 - elapsedMs(b, nowMs)),
    // Time left to tap "I'm still here" / before a long hold stops the block. Display only.
    confirm_left_ms: waiting && b.timer_ended_at ? Math.max(0, Date.parse(b.timer_ended_at) + GRACE_MS - nowMs) : null,
    hold_left_ms: !waiting && b.held_at ? Math.max(0, Date.parse(b.held_at) + GRACE_MS - nowMs) : null,
  };
}

/** The member's live block: running (maybe on hold) or waiting for "I'm still here". At most one exists. */
async function getRunning(admin: Admin, userId: string): Promise<Block | null> {
  const { data, error } = await admin
    .from("focus_blocks")
    .select(COLS)
    .eq("user_id", userId)
    .in("status", ["running", "awaiting_confirm"])
    .maybeSingle();
  if (error) throw error;
  return (data as Block | null) ?? null;
}

async function askForReward(admin: Admin, b: Block): Promise<RewardResult | null> {
  const { data, error } = await admin.rpc("grant_reward", {
    p_user_id: b.user_id,
    p_event_type: "focus_block_complete",
    p_source_key: `focus:${b.id}`,
    p_meta: { minutes: b.minutes, activity: b.activity },
  });
  if (error) {
    console.error("focus-block: grant_reward failed:", error);
    return null;
  }
  const result = data as RewardResult;
  await admin.from("focus_blocks").update({ reward: result }).eq("id", b.id);
  return result;
}

type Settled =
  | { outcome: "completed"; block: Block; reward: RewardResult | null }
  | { outcome: "abandoned"; block: Block; reason: "unconfirmed" | "paused_too_long" };

/**
 * Applies the time rules to the member's live block, using server time only:
 *   - on hold for over 1 hour             -> abandoned (paused_too_long)
 *   - timer ran out, timer-only activity  -> completed at once, no reward
 *   - timer ran out                       -> awaiting_confirm
 *   - awaiting_confirm for over 1 hour    -> abandoned (unconfirmed)
 * Each step is a guarded update, so two tabs asking at once can't both win.
 * Returns what ended the block, if anything; null if it is still live.
 */
async function settleIfDone(admin: Admin, input: Block, nowMs: number): Promise<Settled | null> {
  let b = input;

  if (b.status === "running" && b.held_at) {
    const stopAt = Date.parse(b.held_at) + GRACE_MS;
    if (nowMs <= stopAt) return null;
    const { data, error } = await admin
      .from("focus_blocks")
      .update({ status: "abandoned", abandon_reason: "paused_too_long", ended_at: new Date(stopAt).toISOString() })
      .eq("id", b.id)
      .eq("status", "running")
      .not("held_at", "is", null)
      .select(COLS)
      .maybeSingle();
    if (error) throw error;
    return data ? { outcome: "abandoned", block: data as Block, reason: "paused_too_long" } : null;
  }

  if (b.status === "running") {
    if (elapsedMs(b, nowMs) < b.minutes * 60_000) return null;
    const timerEnd = new Date(Date.parse(b.started_at) + Number(b.held_ms) + b.minutes * 60_000).toISOString();

    if (!earns(b.activity)) {
      // "Just a timer": nothing to confirm and nothing to pay.
      const { data: day, error: dayErr } = await admin.rpc("community_day_of", { p_ts: timerEnd });
      if (dayErr) throw dayErr;
      const { data, error } = await admin
        .from("focus_blocks")
        .update({ status: "completed", timer_ended_at: timerEnd, ended_at: timerEnd, community_day: day })
        .eq("id", b.id)
        .eq("status", "running")
        .select(COLS)
        .maybeSingle();
      if (error) throw error;
      return data ? { outcome: "completed", block: data as Block, reward: null } : null;
    }

    const { data, error } = await admin
      .from("focus_blocks")
      .update({ status: "awaiting_confirm", timer_ended_at: timerEnd })
      .eq("id", b.id)
      .eq("status", "running")
      .is("held_at", null)
      .select(COLS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null; // another request moved it first; the caller re-reads
    b = data as Block;
  }

  if (b.status === "awaiting_confirm" && b.timer_ended_at) {
    const stopAt = Date.parse(b.timer_ended_at) + GRACE_MS;
    if (nowMs <= stopAt) return null;
    const { data, error } = await admin
      .from("focus_blocks")
      .update({ status: "abandoned", abandon_reason: "unconfirmed", ended_at: new Date(stopAt).toISOString() })
      .eq("id", b.id)
      .eq("status", "awaiting_confirm")
      .select(COLS)
      .maybeSingle();
    if (error) throw error;
    return data ? { outcome: "abandoned", block: data as Block, reason: "unconfirmed" } : null;
  }

  return null;
}

/** "I'm still here": completes a block that is waiting for it (once) and asks for its reward. */
async function confirmBlock(admin: Admin, b: Block, nowMs: number): Promise<Settled | null> {
  if (b.status !== "awaiting_confirm" || !b.timer_ended_at) return null;
  const { data: day, error: dayErr } = await admin.rpc("community_day_of", { p_ts: b.timer_ended_at });
  if (dayErr) throw dayErr;
  const { data, error } = await admin
    .from("focus_blocks")
    .update({ status: "completed", confirmed_at: new Date(nowMs).toISOString(), ended_at: b.timer_ended_at, community_day: day })
    .eq("id", b.id)
    .eq("status", "awaiting_confirm")
    .select(COLS)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null; // another tab confirmed (or it was abandoned) first
  const done = data as Block;
  const reward = await askForReward(admin, done);
  return { outcome: "completed", block: { ...done, reward }, reward };
}

async function finishedToday(admin: Admin, userId: string): Promise<number> {
  const { data: today, error: dayErr } = await admin.rpc("community_today");
  if (dayErr || typeof today !== "string") throw dayErr ?? new Error("community_today returned no date");
  const { count, error } = await admin
    .from("focus_blocks")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "completed")
    .not("activity", "in", `(${NO_REWARD_ACTIVITIES.join(",")})`)
    .eq("community_day", today);
  if (error) throw error;
  return count ?? 0;
}

/** Repairs a completed block whose reward request failed earlier (idempotent). */
async function repairLatestReward(admin: Admin, userId: string) {
  const { data } = await admin
    .from("focus_blocks")
    .select(COLS)
    .eq("user_id", userId)
    .eq("status", "completed")
    .not("activity", "in", `(${NO_REWARD_ACTIVITIES.join(",")})`)
    .is("reward", null)
    .order("ended_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data) await askForReward(admin, data as Block);
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    let action = body?.action;
    if (action === "stop") action = "cancel"; // the old name, kept so an open tab from before this update still works
    if (!["status", "start", "hold", "resume", "finish", "confirm", "cancel"].includes(action)) {
      return jsonResponse({ error: "Unknown action" }, 400);
    }

    const admin = getAdminClient();
    const now = Date.now();
    let result: Record<string, unknown> | null = null;
    let notFinished = false;

    let running = await getRunning(admin, user.id);

    // Every action first applies the time rules, so a refresh after the clock ran
    // out (or after the hour ran out) still lands in the right state.
    if (running) {
      const settled = await settleIfDone(admin, running, now);
      if (settled) {
        result =
          settled.outcome === "completed"
            ? { outcome: "completed", minutes: settled.block.minutes, activity: settled.block.activity, reward: settled.reward }
            : { outcome: "abandoned", reason: settled.reason, minutes: settled.block.minutes, activity: settled.block.activity, reward: null };
        running = null;
      } else {
        running = await getRunning(admin, user.id); // null if another request settled it just now
      }
    }

    if (action === "start") {
      const minutes = body?.minutes;
      const activity = body?.activity;
      if (!LENGTHS.includes(minutes)) return jsonResponse({ error: "Pick one of the available lengths" }, 400);
      if (!ACTIVITIES.includes(activity)) return jsonResponse({ error: "Pick what you're doing" }, 400);
      let goal: string | null = null;
      if (typeof body?.goal === "string") {
        const g = body.goal.trim();
        if (g.length > MAX_GOAL_LENGTH) return jsonResponse({ error: `Keep the goal under ${MAX_GOAL_LENGTH} characters` }, 400);
        goal = g.length > 0 ? g : null;
      }
      if (!running) {
        const { data, error } = await admin
          .from("focus_blocks")
          .insert({ user_id: user.id, minutes, activity, goal })
          .select(COLS)
          .single();
        if (error) {
          if (error.code === "23505") running = await getRunning(admin, user.id); // lost a double-click race
          else throw error;
        } else {
          running = data as Block;
        }
      }
    } else if (action === "hold") {
      if (running && running.status === "running" && !running.held_at) {
        const { data, error } = await admin
          .from("focus_blocks")
          .update({ held_at: new Date(now).toISOString() })
          .eq("id", running.id)
          .eq("status", "running")
          .is("held_at", null)
          .select(COLS)
          .maybeSingle();
        if (error) throw error;
        running = (data as Block | null) ?? (await getRunning(admin, user.id));
      }
    } else if (action === "resume") {
      if (running && running.status === "running" && running.held_at) {
        const add = Math.max(0, now - Date.parse(running.held_at));
        const { data, error } = await admin
          .from("focus_blocks")
          .update({ held_at: null, held_ms: Number(running.held_ms) + add })
          .eq("id", running.id)
          .eq("status", "running")
          .eq("held_at", running.held_at) // a second tab can't add the same hold twice
          .select(COLS)
          .maybeSingle();
        if (error) throw error;
        running = (data as Block | null) ?? (await getRunning(admin, user.id));
      }
    } else if (action === "finish") {
      // The browser's timer hit zero and asked. Settling already happened above:
      // still "running" means the server's clock says there is time left.
      if (running && running.status === "running") notFinished = true;
    } else if (action === "confirm") {
      if (running && running.status === "awaiting_confirm") {
        const done = await confirmBlock(admin, running, now);
        if (done) {
          result = { outcome: "completed", minutes: done.block.minutes, activity: done.block.activity, reward: done.outcome === "completed" ? done.reward : null };
          running = null;
        } else {
          running = await getRunning(admin, user.id);
        }
      }
    } else if (action === "cancel") {
      if (running) {
        const { data, error } = await admin
          .from("focus_blocks")
          .update({ status: "stopped_early", ended_at: new Date(now).toISOString() })
          .eq("id", running.id)
          .in("status", ["running", "awaiting_confirm"])
          .select("id,minutes,activity")
          .maybeSingle();
        if (error) throw error;
        if (data) {
          result = { outcome: "cancelled", minutes: data.minutes, activity: data.activity, reward: null };
          running = null;
        } else {
          running = await getRunning(admin, user.id);
        }
      }
    } else if (action === "status") {
      await repairLatestReward(admin, user.id);
    }

    return jsonResponse({
      block: running ? view(running, now) : null,
      finished_today: await finishedToday(admin, user.id),
      result,
      not_finished: notFinished,
    });
  } catch (err) {
    console.error("focus-block failed:", err);
    return jsonResponse({ error: "Could not process your Focus Block" }, 500);
  }
});
