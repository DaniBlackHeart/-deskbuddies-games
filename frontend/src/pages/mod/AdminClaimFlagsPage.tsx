import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";

// Duplicate-claim flags (design: Rewards and corrections). Admins only; read-only. Everything comes from the reward ledger via admin-money (migration 0116).
// The ledger already refuses a second row for the same real action, so these are SIGNS to look at, never proof, and nothing here changes anything.
// To act on one, open the member in the Reward ledger and use Undo or Give there (each needs a reason and is logged).

type Who = { id: string; name: string; left: boolean };
type Flags = {
  days: number;
  pair_min: number;
  counts: { paid: number; capped_type: number; capped_daily: number };
  ceiling: (Who & { days_at_ceiling: number; capped_rows: number; xp: number })[];
  top: (Who & { xp: number; deskbits: number; days: number })[];
  pairs: { a_id: string; a: string; b_id: string; b: string; sessions: number }[];
};

const RANGES = [7, 30, 90];

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="card" style={{ padding: 12 }}>
      <div className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>{label}</div>
      <div style={{ fontFamily: "var(--db-font-number)", fontSize: 26, fontWeight: 700 }}>{value.toLocaleString("en-PH")}</div>
      <div className="t-body-sm text-muted">{note}</div>
    </div>
  );
}

export default function AdminClaimFlagsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Flags | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (d: number) => {
    setBusy(true);
    const { data: res, error: err } = await invokeFunction<Flags>("admin-money", { action: "flags", days: d });
    setBusy(false);
    if (err || !res) { setError(err ?? "The flags didn’t load."); return; }
    setError(null);
    setData(res);
  }, []);

  useEffect(() => { void load(days); }, [days, load]);

  const name = (n: string, left?: boolean) => (left ? `${n} (left the server)` : n);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 style={{ margin: 0 }}>Duplicate-claim flags</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>
          A second payout for the same real action can’t happen: the ledger refuses it. These are the other signs worth a look. A flag is a prompt to check, never proof, and nothing here changes anything.
        </p>
      </div>

      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }} role="group" aria-label="Time range">
        {RANGES.map((r) => (
          <button key={r} type="button" className={r === days ? "btn btn-sm" : "btn btn-secondary btn-sm"} aria-pressed={r === days} onClick={() => setDays(r)}>
            Last {r} days
          </button>
        ))}
        {busy && <span className="t-body-sm text-muted" role="status">Loading…</span>}
      </div>

      {error && (
        <section className="card">
          <p role="alert" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load(days)}>Try again</button>
        </section>
      )}

      {data && (
        <>
          <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
            <Stat label="PAID ROWS" value={data.counts.paid} note={`last ${data.days} days`} />
            <Stat label="PAID NOTHING: TYPE CAP" value={data.counts.capped_type} note="a per-activity limit was reached" />
            <Stat label="PAID NOTHING: DAILY CEILING" value={data.counts.capped_daily} note="the day’s XP ceiling was reached" />
          </div>

          <section className="card stack" style={{ gap: 8 }} aria-labelledby="cf-ceil">
            <h2 id="cf-ceil" className="t-h3" style={{ margin: 0 }}>Reached the daily ceiling most often</h2>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>Reaching it is normal for an active member. Look when it is nearly every day.</p>
            {data.ceiling.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>Nobody reached the ceiling in this range.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th scope="col">MEMBER</th><th scope="col">DAYS AT CEILING</th><th scope="col">ROWS THAT PAID NOTHING</th><th scope="col">XP PAID</th></tr></thead>
                  <tbody>
                    {data.ceiling.map((m) => (
                      <tr key={m.id}><th scope="row" style={{ textAlign: "left" }}>{name(m.name, m.left)}</th><td className="t-num">{m.days_at_ceiling}</td><td className="t-num">{m.capped_rows}</td><td className="t-num">{m.xp.toLocaleString("en-PH")}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card stack" style={{ gap: 8 }} aria-labelledby="cf-pairs">
            <h2 id="cf-pairs" className="t-h3" style={{ margin: 0 }}>Same two members, finished live games together again and again</h2>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>
              Pairs who finished {data.pair_min} or more live games where they were the only two players. Friends do this too. It matters only if one account looks like a second account.
            </p>
            {data.pairs.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>No pair reached {data.pair_min} two-player games in this range.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th scope="col">MEMBER</th><th scope="col">AND</th><th scope="col">TWO-PLAYER GAMES</th></tr></thead>
                  <tbody>
                    {data.pairs.map((p) => (
                      <tr key={`${p.a_id}-${p.b_id}`}><th scope="row" style={{ textAlign: "left" }}>{p.a}</th><td>{p.b}</td><td className="t-num">{p.sessions}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card stack" style={{ gap: 8 }} aria-labelledby="cf-top">
            <h2 id="cf-top" className="t-h3" style={{ margin: 0 }}>Top earners</h2>
            {data.top.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>Nothing was paid in this range.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th scope="col">MEMBER</th><th scope="col">XP</th><th scope="col">DESKBITS</th><th scope="col">DAYS ACTIVE</th></tr></thead>
                  <tbody>
                    {data.top.map((m) => (
                      <tr key={m.id}><th scope="row" style={{ textAlign: "left" }}>{name(m.name, m.left)}</th><td className="t-num">{m.xp.toLocaleString("en-PH")}</td><td className="t-num">{m.deskbits.toLocaleString("en-PH")}</td><td className="t-num">{m.days}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
            <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>What to do with a flag</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>
              Open the member in the <Link to="/admin/rewards">Reward ledger</Link>. Undo an entry or give deskbits there; each needs a reason and is written to the <Link to="/admin/log">Admin log</Link>.
              No journals, goals or private content are read here, only ledger totals.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
