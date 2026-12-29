// Plain-words line for one staff action, for the Discord staff log. Keep it in step with describeLog in
// frontend/src/lib/adminLog.ts (the Admin log page): same words, so Discord and the app never disagree.
// It reads only the fixed fields of an action (numbers, titles, names). It never includes the staff-typed reason and never message text.

type Obj = Record<string, unknown>;
export type StaffLogRow = { action: string; actor: string | null; member: string | null; details: Obj | null };

const str = (v: unknown) => (v === null || v === undefined ? "?" : String(v));

export function describeStaffAction(row: StaffLogRow): string {
  const d = (row.details ?? {}) as Obj;
  const b = d.before as Obj | undefined;
  const a = d.after as Obj | undefined;
  const who = row.member ? ` (${row.member})` : "";
  switch (row.action) {
    case "member_record_open": return `Opened a member record${who}`;
    case "note_read": return "Read a note";
    case "note_done": return "Marked a note done";
    case "note_reopen": return "Put a note back to new";
    case "give_deskbits": return `Gave ${str(d.amount)} deskbits${who}`;
    case "ledger_undo": {
      const what = d.item ? `a purchase (${str(d.item)}, item removed)` : "a reward entry";
      return `Undid ${what}${who}: ${str(d.deskbits)} deskbits, ${str(d.xp)} XP taken back`;
    }
    case "sticky_report_dismiss": return "Dismissed a Desk Sticky report";
    case "sticky_report_remove": return `Removed a Desk Sticky${who}`;
    case "sticky_report_remove_restrict": return `Removed a Desk Sticky and restricted the sender${who}`;
    case "sticky_restriction_lift": return `Lifted a Desk Sticky restriction${who}`;
    case "economy_switch": return `Turned ${d.which === "earning" ? "earning" : "the Desk Finds shop"} ${d.after ? "on" : "off"}`;
    case "economy_ceiling": return `Daily XP ceiling ${str(d.before)} → ${str(d.after)}`;
    case "economy_rule":
      return `${str(d.label ?? d.rule)}: ${str(b?.xp)} XP / ${str(b?.deskbits)} deskbits${b?.active ? "" : " (off)"} → ${str(a?.xp)} XP / ${str(a?.deskbits)} deskbits${a?.active ? "" : " (off)"}`
        + (b?.cap !== a?.cap ? `, per day ${str(b?.cap)} → ${str(a?.cap)}` : "");
    case "economy_price":
      return `${str(d.name ?? d.item)}: ${str(b?.price)} → ${str(a?.price)} deskbits${b?.active === a?.active ? "" : a?.active ? " (back on the shelf)" : " (off the shelf)"}`;
    case "quest_add": return `Added a Side Quest (${str(d.name)}, ${str(d.theme)})`;
    case "quest_edit": {
      const keys = Object.keys(a ?? {});
      if (keys.length === 1 && keys[0] === "is_active") return `${a?.is_active ? "Restored" : "Retired"} the Side Quest “${str(d.name)}”`;
      return `Edited the Side Quest “${str(d.name)}” (${keys.map((k) => k.replace(/_/g, " ")).join(", ")})`;
    }
    case "news_create": return `Drafted a What’s new post (“${str(d.title)}”)`;
    case "news_publish": return `Published a What’s new post (“${str(d.title)}”)`;
    case "news_edit": return `Edited a What’s new post (“${str(d.title)}”)`;
    case "news_end": return `Ended a What’s new post (“${str(d.title)}”)`;
    case "news_unschedule": return `Moved a scheduled What’s new post back to a draft (“${str(d.title)}”)`;
    case "calendar_hide": return `Hid “${str(d.title)}” from the Buddy Calendar`;
    case "calendar_show": return `Showed “${str(d.title)}” on the Buddy Calendar`;
    case "calendar_code_view": return `Looked at the host code for “${str(d.title)}”`;
    case "calendar_code_set": return `${d.had_code ? "Replaced" : "Set"} the host code for “${str(d.title)}”`;
    case "calendar_code_clear": return `Cleared the host code for “${str(d.title)}”`;
    case "support_confirmed": return `Confirmed a supporter claim${who}`;
    case "support_unmatched": return `Marked a supporter claim as not matched${who}`;
    case "support_role_removed": return `Recorded a supporter role as removed${who}`;
    case "foundie_window": return `Founding Member window ${str(d.window)} dates changed${a ? ` (${str(a.opens_on)} to ${str(a.closes_on)})` : ""}`;
    case "foundie_give": return `Gave a Founding Member place${who}`;
    case "trophy_grant": return `Granted the ${str(d.trophy).replace(/_/g, " ")} trophy, round “${str(d.round)}” (${str(d.granted)} granted, ${str(d.held)} waiting for sign-in, ${str(d.skipped)} skipped)`;
    case "trophy_revoke": return `Took back a ${str(d.trophy).replace(/_/g, " ")} trophy${d.waiting ? " (waiting for sign-in)" : ""}, round “${str(d.round)}”${who}`;
    default: return row.action;
  }
}

/** One Discord embed for a staff action. Plain text only; the sender adds allowed_mentions so nothing pings. */
export function staffLogEmbed(row: StaffLogRow & { at: string }, kind: "mod" | "admin"): Record<string, unknown> {
  const text = describeStaffAction(row).replace(/\s+/g, " ").trim();
  const actor = (row.actor ?? "A staff member").replace(/\s+/g, " ").trim();
  return {
    description: `**${actor}**: ${text}`.slice(0, 1000),
    color: kind === "mod" ? 0x8aa17f : 0xb5573a,
    footer: { text: kind === "mod" ? "Debbie · Mod log" : "Debbie · Admin log" },
    timestamp: row.at,
  };
}
