import { Link } from "react-router-dom";

// Noctaly points conversion (design: Debbie | Admin and back-end views, Noctaly conversion). Admins only (the route checks that).
// THIS PAGE IS THE BLOCKED STATE, ON PURPOSE. The design says the conversion is blocked until the credit function exists and a snapshot is loaded; neither exists,
// so nothing here loads, matches, credits or applies anything, and no controls pretend to. The three steps are shown switched off with the reason.
// The band table is the conversion draft's provisional table (section 3a, "Rika to confirm"), shown for review. It is NOT stored or enforced anywhere and is not policy.
// The level curve it refers to is real (migration 0093: level 20 = 1,300 XP). The snapshot is private to Dani and a Mod and must not be stored in the project.
// When the credit function and a snapshot format are decided, this page gets its real data and Apply, without changing the layout.

type Band = { band: string; level: string; xp: string; deskbits: string; access: string };
const BANDS: Band[] = [
  { band: "1–9", level: "1", xp: "8", deskbits: "0", access: "none" },
  { band: "10–19", level: "10", xp: "255", deskbits: "1,500", access: "L10" },
  { band: "20–29", level: "12", xp: "380", deskbits: "2,000", access: "L20" },
  { band: "30–39", level: "13", xp: "456", deskbits: "2,375", access: "L20" },
  { band: "40–49", level: "14", xp: "542", deskbits: "2,750", access: "L20" },
  { band: "50–59", level: "15", xp: "639", deskbits: "3,125", access: "L50" },
  { band: "60–69", level: "16", xp: "746", deskbits: "3,500", access: "L50" },
  { band: "70–79", level: "17", xp: "866", deskbits: "3,875", access: "L50" },
  { band: "80–89", level: "18", xp: "997", deskbits: "4,250", access: "L50" },
  { band: "90–99", level: "19", xp: "1,142", deskbits: "4,625", access: "L50" },
  { band: "100+", level: "20 (cap)", xp: "1,300", deskbits: "5,000", access: "L50" },
];

function Stat({ label, value, note, small }: { label: string; value: string; note: string; small?: boolean }) {
  return (
    <div className="card adm-tile">
      <span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>{label}</span>
      <div className="adm-tile__count" style={small ? { fontSize: "1.75rem" } : undefined}>{value}</div>
      <span className="t-body-sm text-muted">{note}</span>
    </div>
  );
}

export default function AdminNoctalyPage() {
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · BETA LAUNCH GRANTS</p>
        <h1 style={{ margin: "2px 0 0" }}>Noctaly points conversion</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          A one-time, capped head start. Shown as a dry run: bands, proposed credit and the access floor. Blocked until the credit function exists and a snapshot is loaded.
        </p>
        <div style={{ marginTop: 8 }}><span className="badge">Admin only</span></div>
      </div>

      <div className="adm-df">
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <section className="card stack" style={{ gap: 4, background: "var(--color-warning-soft, var(--color-bg-alt))" }} role="note">
            <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Dry run only. Nothing is applied.</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>
              The level curve is live (level 20 = 1,300 XP). The credit itself is not built. The amounts below are the proposed band table from the conversion draft, provisional and not policy.
              Member counts stay empty until a snapshot is loaded.
            </p>
          </section>

          <div className="adm-tiers">
            <Stat label="SNAPSHOT" value="None" note="Not loaded yet" small />
            <Stat label="MATCHED" value="–" note="to Debbie accounts" />
            <Stat label="TO REVIEW" value="–" note="unmatched or odd rows" />
          </div>

          <section className="card stack" style={{ gap: 8 }} aria-labelledby="nc-bands">
            <h2 id="nc-bands" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Proposed bands · placeholder, Rika to confirm</h2>
            <div style={{ overflowX: "auto" }}>
              <table className="adm-table">
                <thead>
                  <tr><th scope="col">NOCTALY BAND</th><th scope="col">MEMBERS</th><th scope="col">CREDIT LEVEL</th><th scope="col">BUDDY XP</th><th scope="col">DESKBITS</th><th scope="col">ACCESS</th></tr>
                </thead>
                <tbody>
                  {BANDS.map((b) => (
                    <tr key={b.band}>
                      <th scope="row" style={{ textAlign: "left" }}>{b.band}</th>
                      <td className="text-muted">– (no snapshot)</td>
                      <td>{b.level}</td>
                      <td>{b.xp}</td>
                      <td>{b.deskbits}</td>
                      <td>{b.access}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>
              Nobody is credited above 1,300 XP. The credit stacks on XP already earned, is excluded from leaderboards, and the access floor follows the Noctaly role tier. Deskbits are placeholders and may not be included at all.
              These figures are shown for review only: nothing on this page stores or uses them.
            </p>
          </section>
        </div>

        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <section className="card stack" style={{ gap: 10 }} aria-labelledby="nc-1">
            <div className="row-between" style={{ gap: 8 }}><h2 id="nc-1" className="t-h3" style={{ margin: 0 }}>1 · Load a snapshot</h2><span className="badge">Admin</span></div>
            <p style={{ margin: 0 }}>Dani or a Mod loads the dated Noctaly snapshot (top 100 plus level-role holders). It is kept private and not stored in the project.</p>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="nc-date">Snapshot date</label>
              <input id="nc-date" type="date" disabled />
              <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Becomes part of the key, so a rerun cannot pay twice.</p>
            </div>
            <div><button type="button" className="btn btn-secondary" disabled aria-describedby="nc-1-why">Load snapshot</button></div>
            <p id="nc-1-why" className="t-body-sm text-muted" style={{ margin: 0 }}>Off for now: the snapshot format and where it is kept are not decided.</p>
          </section>

          <section className="card stack" style={{ gap: 10 }} aria-labelledby="nc-2">
            <div className="row-between" style={{ gap: 8 }}><h2 id="nc-2" className="t-h3" style={{ margin: 0 }}>2 · Run the dry run</h2><span className="badge">Admin</span></div>
            <p style={{ margin: 0 }}>Lists each member, band, proposed credit and access floor. Reviewed by Rika and a Mod.</p>
            <div><button type="button" className="btn btn-secondary" disabled aria-describedby="nc-2-why">Run dry run</button></div>
            <p id="nc-2-why" className="t-body-sm text-muted" style={{ margin: 0 }}>Off until a snapshot is loaded.</p>
          </section>

          <section className="card stack" style={{ gap: 10 }} aria-labelledby="nc-3">
            <div className="row-between" style={{ gap: 8 }}><h2 id="nc-3" className="t-h3" style={{ margin: 0 }}>3 · Apply (one time)</h2><span className="badge">Admin + reviewer</span></div>
            <label className="row" style={{ gap: 8, alignItems: "center" }}><input type="checkbox" disabled /><span>Bands and stacking confirmed by Rika</span></label>
            <label className="row" style={{ gap: 8, alignItems: "center" }}><input type="checkbox" disabled /><span>A second person reviewed the dry run</span></label>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="nc-why">Reason (required)</label>
              <textarea id="nc-why" rows={3} disabled />
              <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
            </div>
            <div><button type="button" className="btn btn-secondary" disabled aria-describedby="nc-3-why">Apply conversion</button></div>
            <p id="nc-3-why" className="t-body-sm text-muted" style={{ margin: 0 }}>
              Switched off until both confirmations are recorded and a snapshot exists. When built, applying writes one ledger row per member, keyed to the snapshot date, so running it again changes nothing.
              The confirmations aren’t tickable yet because nothing records them.
            </p>
          </section>

          <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
            <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Still open</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>
              The credit function, the band table, the snapshot, whether beta XP shares the ledger, and whether deskbits are included. See <Link to="/admin/grants">Grants overview</Link>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
