import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import FindSprite from "../components/FindSprite";
import GiftSprite from "../components/GiftSprite";
import Modal from "../components/Modal";
import PixelIcon from "../components/PixelIcon";
import { spotForFind } from "../lib/deskCatalog";
import { useDeskFinds, type Category, type FindItem, type Tier } from "../lib/useDeskFinds";

// Desk Finds: the deskbits shop. Follows the "Debbie Desk Finds" design and the
// Desk Finds draft. Everything comes from the desk-finds Edge Function: the
// catalog, the prices, your balance and every purchase. The browser never sends a
// price, and buying never changes Buddy XP, level or access. While the shop switch
// is off, cards show Paused and you can still look around.
//
// Buying, not-enough and bought are pop-ups (components/Modal.tsx) following
// "Debbie | Pop-ups and reward moments". The Preview button on each card opens My Desk with the item on a copy of the desk (it can't be saved). Not built yet: Little Gifts.
// Gifts show only as a note about the rules, with no gift items or prices. Shop buddies are two locked "Coming soon" cards.
// "Place on my desk" opens My Desk on the spot the item belongs to (spotForFind), and an owned card says which spot that is.

const CATEGORY_LABEL: Record<Category, string> = {
  accessories: "Desk Accessories",
  comfort: "Comfort",
  furniture: "Furniture",
  showpieces: "Showpieces",
  wardrobe: "Buddy Wardrobe",
};
const CATEGORY_ORDER: Category[] = ["accessories", "comfort", "furniture", "showpieces", "wardrobe"];
const TIER_LABEL: Record<Tier, string> = {
  small: "Small Find",
  cozy: "Cozy Find",
  statement: "Statement Find",
  showpiece: "Showpiece",
};

// The pop-ups name the tier in the plural ("Cozy Finds"), as on the design boards.
const TIER_PLURAL: Record<Tier, string> = {
  small: "Small Finds",
  cozy: "Cozy Finds",
  statement: "Statement Finds",
  showpiece: "Showpieces",
};
// Sample set for the "coming later" card. Not for sale, and the prices are placeholders: limits are still being decided.
const GIFTS = [
  { key: "kape", name: "Kape", price: 10 },
  { key: "pandesal", name: "Pandesal", price: 10 },
  { key: "sampaguita", name: "Sampaguita", price: 15 },
  { key: "halo_halo", name: "Halo-halo", price: 25 },
  { key: "cake_slice", name: "Cake slice", price: 30 },
];
const fmt = (n: number) => n.toLocaleString("en-US");

type Dialog =
  | { kind: "buy"; key: string; note?: string }
  | { kind: "short"; key: string }
  | { kind: "bought"; key: string; balance: number }
  | { kind: "message"; key: string; text: string };

// Furniture needs a room view that does not exist yet, so it can't sit on the top-down desk.
const placeable = (it: FindItem) => it.category !== "furniture";

/** The card line for a style swatch. The cozy mat is placed on the grid; the other looks are applied. */
const styleNote = (it: FindItem) =>
  it.key === "cozy_desk_mat"
    ? "A mat for your desk. Place it from Decorate, anywhere under your things."
    : `A look for your desk${it.key === "keyboard_colourway" ? ", in sage, rose or dusk" : ""}. Apply it from Decorate. It takes no space.`;

/** Where an owned item is used from. Furniture has no spot, so it keeps the plain line. */
function ownedLine(it: FindItem): string {
  const sp = spotForFind(it.key);
  if (!sp) return "Owned.";
  if (sp === "wardrobe") return "Owned. Put it on a buddy from Decorate, under Buddies.";
  if (sp === "looks" && it.key !== "cozy_desk_mat") return "Owned. Apply it from Decorate, under Desk top.";
  return "Owned. Place it from Decorate, in Your items.";
}

export default function DeskFindsPage() {
  const { data, loading, error, buying, buy, reload } = useDeskFinds();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Category | "all">("all");
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const dialogItem = dialog ? data?.items.find((i) => i.key === dialog.key) ?? null : null;
  const close = () => setDialog(null);

  async function confirm(item: FindItem) {
    const r = await buy(item);
    if (r.status === "purchased") setDialog({ kind: "bought", key: item.key, balance: r.balance ?? 0 });
    else if (r.status === "insufficient") setDialog({ kind: "short", key: item.key });
    else if (r.status === "price_changed") setDialog({ kind: "buy", key: item.key, note: `The price changed to ${r.price} deskbits. Nothing was spent. Have another look and decide again.` });
    else if (r.status === "already_owned") setDialog({ kind: "message", key: item.key, text: `You already have ${item.name}. Nothing was spent.` });
    else if (r.status === "shop_closed") setDialog({ kind: "message", key: item.key, text: "The shop is paused right now. Nothing was spent." });
    else if (r.status === "unavailable") setDialog({ kind: "message", key: item.key, text: "That item isn't in the shop any more. Nothing was spent." });
    else if (r.status === "error") setDialog({ kind: "message", key: item.key, text: "That didn't go through, and nothing was spent. The shop is showing the latest again." });
  }

  // Opens My Desk with the item put on a copy of the desk. It can't be saved, so it works whether or not you can afford it.
  function previewOnDesk(item: FindItem) {
    const sp = spotForFind(item.key);
    navigate(`/my-desk?decorate=1&preview=${encodeURIComponent(item.key)}${sp ? `&spot=${sp}` : ""}`);
  }

  const items = data?.items ?? [];
  const shown = items.filter((i) => filter === "all" || i.category === filter);
  const counts = (c: Category) => items.filter((i) => i.category === c).length;
  const categories = CATEGORY_ORDER.filter((c) => counts(c) > 0);

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page df-page" id="desk-finds">
        <Link to="/my-desk" className="page-back">
          <span aria-hidden="true">‹</span> Back to My Desk
        </Link>
        <div className="df-title">
          <PixelIcon name="desk-finds" size={48} />
          <div>
            <h1 className="t-h1" style={{ margin: 0 }}>Desk Finds</h1>
            <p className="text-muted t-subtitle" style={{ margin: "4px 0 0" }}>
              Little things for your desk and your buddies. Pick what makes your space feel like yours.
            </p>
          </div>
        </div>

        {loading && !data ? (
          <p className="text-muted t-body" role="status">Opening the shop…</p>
        ) : error && !data ? (
          <div className="df-balance" role="alert">
            <p className="t-body" style={{ margin: 0 }}>{error}</p>
            <button type="button" className="df-btn df-btn--primary" onClick={reload}>Try again</button>
          </div>
        ) : data ? (
          <>
            <div className="df-balance">
              <span className="df-balance__num">
                <PixelIcon name="deskbits" size={32} />
                <span className="df-num df-num--big">{data.balance}</span>
                <span className="t-body" style={{ fontWeight: 700 }}>deskbits to spend</span>
              </span>
              <span className="t-body-sm text-muted df-balance__text">
                {data.shop_open
                  ? "Everything here is earned with deskbits. No money buys these. Spending never changes your Buddy XP, level or access."
                  : "The shop is paused. You can still look around. Spending never changes your Buddy XP, level or access."}
              </span>
            </div>

            <section aria-labelledby="df-browse-h" className="df-stack">
              <h2 className="t-h2" id="df-browse-h" style={{ margin: 0 }}>Browse</h2>
              <div role="group" aria-label="Category" className="df-chips">
                <button type="button" className={"df-chip" + (filter === "all" ? " df-chip--on" : "")} aria-pressed={filter === "all"} onClick={() => { setFilter("all"); }}>
                  All ({items.length})
                </button>
                {categories.map((c) => (
                  <button key={c} type="button" className={"df-chip" + (filter === c ? " df-chip--on" : "")} aria-pressed={filter === c} onClick={() => { setFilter(c); }}>
                    {CATEGORY_LABEL[c]} ({counts(c)})
                  </button>
                ))}
              </div>

              {shown.length === 0 ? (
                <p className="text-muted t-body" style={{ margin: 0 }}>Nothing in the shop right now.</p>
              ) : (
                <ul className="df-grid">
                  {shown.map((it) => {
                    const short = !it.owned && data.shop_open && data.balance < it.price;
                    const canBuy = !it.owned && data.shop_open && !short;
                    const pct = Math.max(0, Math.min(100, Math.round((data.balance / it.price) * 100)));
                    const descId = "df-d-" + it.key;
                    return (
                      <li key={it.key} className="df-card">
                        <div className={"df-art df-art--" + it.category}><FindSprite itemKey={it.key} /></div>
                        <h3 className="df-card__name">{it.name}</h3>
                        <div className="df-tags">
                          <span className="df-tag">{TIER_LABEL[it.tier]}</span>
                          {it.is_style && <span className="df-tag df-tag--style">Style</span>}
                        </div>
                        {(it.is_style || it.note) && <p className="df-note">{it.is_style ? styleNote(it) : it.note}</p>}
                        <span className="df-price">
                          <PixelIcon name="deskbits" size={16} />
                          <span className="df-num">{it.price}</span>
                          <span className="t-body-sm text-muted">deskbits</span>
                        </span>
                        {short && (
                          <div className="df-progress" id={descId}>
                            <div aria-hidden="true" className="df-progress__bar"><div className="df-progress__fill" style={{ width: pct + "%" }} /></div>
                            <span className="df-count">{data.balance} of {it.price} deskbits</span>
                          </div>
                        )}
                        {it.owned && <p className="df-status">{ownedLine(it)}</p>}
                        {!it.owned && !data.shop_open && <p className="df-status">The shop is paused right now.</p>}
                        <div className="df-actions">
                          {placeable(it) && (
                            <button type="button" className="df-btn df-btn--side" onClick={() => previewOnDesk(it)}>
                              Preview<span className="sr-only"> {it.name} on my desk</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className={"df-btn" + (canBuy ? " df-btn--primary" : "")}
                            aria-disabled={!canBuy && !short}
                            aria-describedby={short ? descId : undefined}
                            onClick={() => {
                              if (canBuy) setDialog({ kind: "buy", key: it.key });
                              else if (short) setDialog({ kind: "short", key: it.key });
                            }}
                          >
                            {it.owned ? "Owned" : !data.shop_open ? "Paused" : short ? "See progress" : "Buy"}
                            <span className="sr-only"> {it.name}</span>
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                Prices may change as we learn how much people earn. What you paid stays yours, and anything you own stays in My Stuff even if it leaves the shop.
              </p>
            </section>

            <section aria-labelledby="df-gifts-h" className="df-later df-gifts">
              <h2 className="t-h3" id="df-gifts-h" style={{ margin: 0 }}>Little Gifts</h2>
              <p className="t-body text-muted" style={{ margin: 0 }}>
                Coming later. Send a small treat to a friend. They get the item only, and gifts never pay XP to either side. Your message is visible to members, and we will say so before you send. Limits are still being decided, so these are not for sale yet.
              </p>
              <ul className="df-gifts__list">
                {GIFTS.map((g) => (
                  <li key={g.key} className="df-gifts__chip">
                    <GiftSprite artKey={g.key} />
                    {g.name} <span className="df-num">{g.price}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="df-buddies-h" className="df-later">
              <h2 className="t-h3" id="df-buddies-h" style={{ margin: 0 }}>Shop buddies</h2>
              <p className="t-body text-muted" style={{ margin: 0 }}>
                Coming soon. Some buddies will join the shop later. None are for sale yet, and none have a price.
              </p>
              <ul className="df-grid">
                {[1, 2].map((n) => (
                  <li key={n} className="df-card df-card--soon">
                    <div className="df-art" aria-hidden="true"><span className="t-body-sm text-muted">Art placeholder</span></div>
                    <h3 className="df-card__name">Shop buddy <span className="df-tag">Coming soon</span></h3>
                    <div className="df-actions">
                      <button type="button" className="df-btn" aria-disabled="true">Not ready<span className="sr-only"> (shop buddy {n})</span></button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <p className="t-body-sm text-muted" style={{ margin: 0 }}>
              Supporter items are separate from this shop. They have no deskbits price, and they never give XP, deskbits or access.
            </p>
          </>
        ) : null}
      {dialog && data && dialogItem && (
        <Modal
          title={
            dialog.kind === "buy" ? "Buy this find?" : dialog.kind === "short" ? "Not quite enough yet" : dialog.kind === "bought" ? "It’s yours" : "Desk Finds"
          }
          busy={buying}
          focusKey={dialog.kind}
          onClose={close}
        >
          {dialog.kind === "message" ? (
            <>
              <p className="dbm-text" role="alert">{dialog.text}</p>
              <div className="dbm-actions">
                <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={close}>Close</button>
              </div>
            </>
          ) : (
            <>
              <div className="dbm-item">
                <div className={"dbm-tile df-art--" + dialogItem.category}><FindSprite itemKey={dialogItem.key} maxW={84} maxH={84} /></div>
                <div style={{ minWidth: 0 }}>
                  <p className="dbm-kicker">{dialog.kind === "bought" ? "Bought" : "Desk Finds"}</p>
                  {dialog.kind === "bought" ? (
                    <p className="dbm-name">{dialogItem.name} is in My Stuff.</p>
                  ) : (
                    <>
                      <p className="dbm-name">{dialogItem.name}</p>
                      <p className="dbm-sub">{TIER_PLURAL[dialogItem.tier]}</p>
                    </>
                  )}
                  {dialog.kind === "bought" && (
                    <p className="dbm-sub dbm-sub--row">
                      You have <span className="df-num">{fmt(dialog.balance)}</span><PixelIcon name="deskbits" size={16} /> left.
                    </p>
                  )}
                </div>
              </div>

              {dialog.kind === "buy" && (
                <>
                  {dialog.note && <p className="dbm-text dbm-notice" role="alert">{dialog.note}</p>}
                  <dl className="dbm-sums">
                    <div><dt>Price</dt><dd><span className="df-num">{fmt(dialogItem.price)}</span><PixelIcon name="deskbits" size={16} /></dd></div>
                    <div><dt>You have</dt><dd><span className="df-num">{fmt(data.balance)}</span><PixelIcon name="deskbits" size={16} /></dd></div>
                    <div className="dbm-sums__after"><dt>After buying</dt><dd><span className="df-num">{fmt(Math.max(0, data.balance - dialogItem.price))}</span><PixelIcon name="deskbits" size={16} /></dd></div>
                  </dl>
                  <p className="dbm-text">Only your deskbits change. Your Buddy XP, level and access stay the same. Purchases can’t be undone here; a mod can help if something goes wrong.</p>
                  <div className="dbm-actions">
                    <button type="button" className="df-btn df-btn--primary" data-autofocus disabled={buying} aria-busy={buying || undefined} onClick={() => void confirm(dialogItem)}>
                      {buying ? "Buying…" : `Buy for ${fmt(dialogItem.price)}`}
                    </button>
                    <button type="button" className="df-btn" disabled={buying} onClick={close}>Not now</button>
                  </div>
                </>
              )}

              {dialog.kind === "short" && (
                <>
                  <div className="dbm-short">
                    <div className="dbm-short__row">
                      <span className="dbm-short__count"><span className="df-num">{fmt(data.balance)}</span><PixelIcon name="deskbits" size={16} /> of <span className="df-num">{fmt(dialogItem.price)}</span></span>
                      <span className="dbm-short__unit">deskbits</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Deskbits toward this find"
                      aria-valuemin={0}
                      aria-valuemax={dialogItem.price}
                      aria-valuenow={Math.min(data.balance, dialogItem.price)}
                      className="dbm-short__bar"
                    >
                      <div className="dbm-short__fill" style={{ width: Math.min(100, Math.round((data.balance / dialogItem.price) * 100)) + "%" }} />
                    </div>
                  </div>
                  <p className="dbm-text">Deskbits come from taking part, so there’s no rush. It will be here when you’re ready.</p>
                  <div className="dbm-actions">
                    <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={close}>Close</button>
                  </div>
                </>
              )}

              {dialog.kind === "bought" && (
                <>
                  <div className="dbm-actions">
                    {placeable(dialogItem) ? (
                      <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={() => { const sp = spotForFind(dialogItem.key); navigate(sp ? `/my-desk?decorate=1&spot=${sp}` : "/my-desk?decorate=1"); }}>Place on my desk</button>
                    ) : (
                      <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={() => navigate("/my-desk")}>See it in My Stuff</button>
                    )}
                    <button type="button" className="df-btn" onClick={close}>Keep browsing</button>
                  </div>
                </>
              )}
            </>
          )}
        </Modal>
      )}
      </main>
    </div>
  );
}
