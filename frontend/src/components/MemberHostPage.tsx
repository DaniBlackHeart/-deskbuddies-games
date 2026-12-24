import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "./AppHeader";
import PixelIcon from "./PixelIcon";
import { gameInfo, type GameKey } from "../lib/gameCatalog";
import { MANAGE, WHEEL_GROUPS, type ManageGroup, type ManageRow } from "../lib/gameManage";
import { invokeFunction, supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";

// The one hosting page for every game, shown to everyone at /mod/sets, /mod/feud-sets,
// /mod/impostor-categories, /mod/wheel-categories and /mod/rebus-sets.
// Members: pick the options and a set or category (or random), then open the lobby.
// They only receive each set's name and size (host_content_options(), migration 0045),
// never questions, answers, words or puzzles.
// MODs: the same page plus New / Import / Edit / Delete / Archived (lib/gameManage.tsx),
// which is what the old MOD list pages did. The editors stay MOD-only routes.
// Starting a game always goes through the game's host Edge Function.

type Choice = { id: string; name: string; item_count: number; extra_count?: number };

const INTRO: Record<GameKey, string> = {
  trivia: "Pick the pace and a question set (or a random mix). Players join the lobby and tag themselves ready, then the game starts on its own.",
  feud: "Pick a set for the board, then open the lobby. Two teams will form as members join.",
  uno: "Open the lobby and deal as soon as everyone is in.",
  in_between: "Open the lobby. The first round is dealt as soon as everyone is ready.",
  bomb_party: "Open the lobby. The first bomb is lit as soon as everyone is ready.",
  impostor: "Pick a category and one word is chosen at random for the round.",
  wheel: "Choose solo or teams. A new category comes up each round.",
  rebus: "Choose the pace and whether people play solo or in teams. Puzzles are mixed from every set.",
};

const UNITS: Partial<Record<GameKey, string>> = {
  trivia: "question",
  feud: "board question",
  impostor: "word",
  wheel: "phrase",
  rebus: "puzzle",
};

// Wheel and Rebus fill themselves, so members can't pick from these lists. They
// just see what is in the mix (read-only), the same list a MOD manages.
const BROWSE: Partial<Record<GameKey, string>> = {
  wheel: "Categories in the mix",
  rebus: "Sets in the mix",
};

export default function MemberHostPage({ gameKey }: { gameKey: GameKey }) {
  const game = gameInfo(gameKey)!;
  const navigate = useNavigate();
  const { profile, session } = useAuth();
  const userId = session?.user.id;
  const isMod = !!profile?.is_mod;
  const manage = isMod ? MANAGE[gameKey] : undefined;
  const [rows, setRows] = useState<ManageRow[] | undefined>(undefined);
  // Keyed by card, so each list opens its own form, import and archive view.
  const [showArchived, setShowArchived] = useState<string | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [importing, setImporting] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pace, setPace] = useState<"chill" | "hard">("chill");
  const [teams, setTeams] = useState<"solo" | "team">("solo");
  const browse = !isMod ? BROWSE[game.key] : undefined;
  const [choices, setChoices] = useState<Choice[] | undefined>(game.content || browse ? undefined : []);
  const [bonusIds, setBonusIds] = useState<string[]>([]);
  const [choice, setChoice] = useState(""); // "" = random
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!manage) return;
    let cancelled = false;
    manage.load().then((r) => {
      if (!cancelled) setRows(r);
    });
    return () => {
      cancelled = true;
    };
  }, [manage, reloadKey]);

  useEffect(() => {
    if ((!game.content && !browse) || isMod) return;
    let cancelled = false;
    supabase.rpc("host_content_options").then(({ data }) => {
      if (cancelled) return;
      const rows = ((data ?? []) as (Choice & { game: string })[]).filter((r) => r.game === game.key);
      setChoices(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [game, isMod, browse]);

  // Members only: which of the wheel categories belong to the Bonus Round.
  useEffect(() => {
    if (isMod || game.key !== "wheel") return;
    let cancelled = false;
    supabase.rpc("wheel_bonus_category_ids").then(({ data }) => {
      if (!cancelled) setBonusIds((data ?? []) as string[]);
    });
    return () => {
      cancelled = true;
    };
  }, [game, isMod]);

  async function createNew(group: string) {
    if (!manage || !userId || !newName.trim()) return;
    setBusyId("new");
    const id = await manage.create(newName, userId, group || undefined);
    setBusyId(null);
    if (!id) {
      setNotice("Could not create that. Please try again.");
      return;
    }
    navigate(manage.editorPath(id));
  }

  async function removeRow(row: ManageRow) {
    if (!manage?.remove) return;
    if (!window.confirm(manage.deleteConfirm ?? "Delete this?")) return;
    setBusyId(row.id);
    setNotice(null);
    const result = await manage.remove(row.id);
    setBusyId(null);
    if (result.outcome === "error" || result.outcome === "blocked") setNotice(result.message);
    else if (result.outcome === "archived") setNotice(manage.archivedNotice ?? "Archived instead of deleted.");
    setReloadKey((k) => k + 1);
  }

  async function restoreRow(row: ManageRow) {
    if (!manage?.restore) return;
    setBusyId(row.id);
    setNotice(null);
    const result = await manage.restore(row.id);
    setBusyId(null);
    if (result.outcome === "error" || result.outcome === "blocked") setNotice(result.message);
    setReloadKey((k) => k + 1);
  }

  async function start() {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { action: "create_session", ...game.createBody };
    if (game.content) {
      if (choice) body[game.content.param] = choice;
      else Object.assign(body, game.content.randomBody ?? {});
    }
    if (game.hostOptions.pace) body.mode = pace;
    if (game.hostOptions.teams) body.game_mode = teams;
    if (game.startFunction) body.action = "start_game";
    const { data, error: err } = await invokeFunction(game.startFunction ?? game.hostFunction, body);
    setBusy(false);
    if (err || !data?.session?.id) {
      setError(err ?? (game.startFunction ? "Could not start the game. Please try again." : "Could not open the lobby. Please try again."));
      return;
    }
    // Server-run games have no host page: everyone, including the member who
    // started it, waits in the lobby.
    navigate(game.startFunction ? game.lobbyPath : game.hostPath(data.session.id));
  }

  const unit = UNITS[game.key] ?? "item";
  // What can be picked: members get the name+size list, MODs the full list they manage.
  const options: { id: string; name: string; detail: string; group?: string }[] | undefined = isMod
    ? rows?.filter((r) => !r.archived)
    : choices?.map((c) => ({ id: c.id, name: c.name, detail:
          `${c.item_count} ${unit}${c.item_count === 1 ? "" : "s"}` +
          (game.key === "rebus" ? ` · ${c.extra_count ?? 0} sprint puzzle${c.extra_count === 1 ? "" : "s"}` : ""),
        group: game.key === "wheel" ? (bonusIds.includes(c.id) ? "bonus" : "preliminary") : undefined,
      }));
  const chosenName = choice ? options?.find((c) => c.id === choice)?.name : game.content?.randomLabel;
  const archivedRows = rows?.filter((r) => r.archived) ?? [];
  const hasOptions = !!(game.hostOptions.pace || game.hostOptions.teams);

  const startButton = (
    <button type="button" className="rb-open" onClick={start} disabled={busy}>
      {game.startFunction ? (busy ? "Starting…" : "Start a game") : busy ? "Opening the lobby…" : "Open the lobby"}
    </button>
  );
  const summary = [
    game.title,
    chosenName,
    game.hostOptions.pace ? (pace === "hard" ? "Hard" : "Chill") : null,
    game.hostOptions.teams ? (teams === "team" ? "Teams" : "Solo") : null,
  ].filter(Boolean).join(" · ");

  // One card per list: most games have a single one, the wheel has two.
  function renderList(group?: ManageGroup) {
    const key = group?.key ?? "";
    const headingId = key ? `mh-choice-${key}` : "mh-choice-h";
    const list = group ? options?.filter((c) => c.group === key) : options;
    const archived = group ? archivedRows.filter((r) => r.group === key) : archivedRows;
    return (
    <section key={key} className={group ? "rb-section db-panel" : "rb-section"} aria-labelledby={headingId}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: "var(--space-3)" }}>
        <h2 className="t-h2" id={headingId} style={{ margin: 0 }}>
          {group ? group.label : game.content ? game.content.label : manage ? `Manage ${manage.noun}s` : (browse ?? "")}
        </h2>
        {manage && (
          <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
            {manage.renderImport && (
              <button type="button" className="rb-open rb-open--secondary" onClick={() => setImporting(key)}>
                {manage.importLabel}
              </button>
            )}
            <button type="button" className="rb-open rb-open--secondary" onClick={() => {
              setNewName("");
              setCreating((v) => (v === key ? null : key));
            }}>
              + New {manage.noun}
            </button>
          </div>
        )}
      </div>
      {group && (
        <p className="t-body text-muted" style={{ margin: 0 }}>
          {group.hint}
        </p>
      )}

      {manage && creating === key && (
        <form
          className="row"
          style={{ gap: "8px", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            createNew(key);
          }}
        >
          <input
            className="input"
            style={{ flex: "1 1 240px" }}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={manage.placeholder}
            aria-label={`New ${manage.noun} name`}
            autoFocus
          />
          <button type="submit" className="rb-open" disabled={!newName.trim() || busyId === "new"}>
            {busyId === "new" ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {options === undefined && <p className="text-muted">Loading…</p>}
      {options !== undefined && (
        <div className="rb-grid">
          {game.content && (
            <button type="button" className="rb-card rb-choice" aria-pressed={choice === ""} onClick={() => setChoice("")}>
              <h3 className="rb-card__title">🎲 {game.content.randomLabel}</h3>
              <p className="t-body text-muted" style={{ margin: 0 }}>Let the server pick for you.</p>
            </button>
          )}
          {list?.map((c) => (
            <div key={c.id} className="rb-card" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {game.content ? (
                <button
                  type="button"
                  className="rb-choice"
                  style={{ all: "unset", cursor: "pointer", display: "block" }}
                  aria-pressed={choice === c.id}
                  onClick={() => setChoice(c.id)}
                >
                  <h3 className="rb-card__title">{choice === c.id ? "✓ " : ""}{c.name}</h3>
                  <p className="t-body text-muted" style={{ margin: 0 }}>{c.detail}</p>
                </button>
              ) : (
                <div>
                  <h3 className="rb-card__title">{c.name}</h3>
                  <p className="t-body text-muted" style={{ margin: 0 }}>{c.detail}</p>
                </div>
              )}
              {manage && (
                <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                  <Link to={manage.editorPath(c.id)} className="rb-open rb-open--secondary">Edit</Link>
                  {manage.remove && (
                    <button type="button" className="rb-open rb-open--secondary" disabled={busyId === c.id} onClick={() => removeRow(c as ManageRow)}>
                      {busyId === c.id ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {manage && list !== undefined && list.length === 0 && (
        <p className="text-muted">Nothing here yet. Use “+ New {manage.noun}” to add one.</p>
      )}

      {manage?.restore && archived.length > 0 && (
        <div>
          <button type="button" className="rb-open rb-open--secondary" onClick={() => setShowArchived((v) => (v === key ? null : key))} aria-expanded={showArchived === key}>
            {showArchived === key ? "Hide archived" : `Show archived (${archived.length})`}
          </button>
          {showArchived === key && (
            <div className="rb-grid" style={{ marginTop: "var(--space-3)" }}>
              {archived.map((r) => (
                <div key={r.id} className="rb-card" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div>
                    <h3 className="rb-card__title">{r.name}</h3>
                    <p className="t-body text-muted" style={{ margin: 0 }}>{r.detail} · archived</p>
                  </div>
                  <div>
                    <button type="button" className="rb-open rb-open--secondary" disabled={busyId === r.id} onClick={() => restoreRow(r)}>
                      Restore
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
    );
  }

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page rb-page">
        <Link to="/games" className="page-back">
          <span aria-hidden="true">‹</span> Back to Reality Break
        </Link>

        <div className="row" style={{ gap: "var(--space-3)", alignItems: "center" }}>
          <span className="rb-icon" aria-hidden="true">
            <PixelIcon name={game.icon} size={64} />
          </span>
          <div>
            <h1 className="t-h1" style={{ margin: 0 }}>{game.startFunction ? "Start" : "Host"} {game.title}</h1>
            <p className="text-muted t-subtitle" style={{ margin: 0 }}>{INTRO[game.key]}</p>
          </div>
        </div>

        <section className="rb-section" aria-label="Game options and start" aria-live="polite">
          <div className="row" style={{ gap: "var(--space-4)", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between" }}>
            {hasOptions && (
              <div className="row" style={{ gap: "var(--space-4)", flexWrap: "wrap", alignItems: "flex-end" }}>
                {game.hostOptions.pace && (
                  <div>
                    <h2 className="t-h3" style={{ margin: "0 0 8px" }}>Pace</h2>
                    <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                      <button type="button" className="rb-pill" aria-pressed={pace === "chill"} onClick={() => setPace("chill")}>😌 Chill</button>
                      <button type="button" className="rb-pill" aria-pressed={pace === "hard"} onClick={() => setPace("hard")}>🔥 Hard</button>
                    </div>
                  </div>
                )}
                {game.hostOptions.teams && (
                  <div>
                    <h2 className="t-h3" style={{ margin: "0 0 8px" }}>Players</h2>
                    <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                      <button type="button" className="rb-pill" aria-pressed={teams === "solo"} onClick={() => setTeams("solo")}>🙋 Solo</button>
                      <button type="button" className="rb-pill" aria-pressed={teams === "team"} onClick={() => setTeams("team")}>🤝 Teams</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div style={{ marginLeft: hasOptions ? undefined : 0 }}>{startButton}</div>
          </div>
          <p className="t-body text-muted" style={{ margin: 0 }}>{summary}</p>
          {error && (
            <p className="hint" role="alert" style={{ margin: 0 }}>
              {error}
            </p>
          )}
        </section>

        {notice && (
          <p className="hint" role="alert" style={{ margin: 0 }}>
            {notice}
          </p>
        )}

        {(game.content || manage || browse) &&
          (game.key === "wheel" ? WHEEL_GROUPS.map((g) => renderList(g)) : renderList())}

        {importing !== null && manage?.renderImport &&
          manage.renderImport(
            () => setImporting(null),
            () => {
              setImporting(null);
              setReloadKey((k) => k + 1);
            },
            userId,
            importing || undefined
          )}
      </main>
    </div>
  );
}
