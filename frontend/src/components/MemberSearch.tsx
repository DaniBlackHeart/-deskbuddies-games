import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { MIN_QUERY, useMemberSearch, type AroundPerson } from "../lib/useWhosAround";

// Find a member (header search, 2 Dec 2026). A search icon beside deskbits; the
// search box exists only while it is open. Results show only what the server
// marks member-visible. A row opens that member's profile (your own row opens
// your Buddy Profile). Escape, an outside click, or tabbing out closes it.

function SearchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="8" cy="8" r="5" />
      <path d="M12 12l4 4" />
    </svg>
  );
}

function Avatar({ person }: { person: AroundPerson }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="wa-avatar" aria-hidden="true">
      {person.avatar_url && !failed ? (
        <img src={person.avatar_url} alt="" width={44} height={44} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        (person.name[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}

function subLine(p: AroundPerson): string {
  if (p.focus_minutes_left !== null) return `Focus Block, about ${p.focus_minutes_left} min left`;
  return p.here_today ? "Checked in today" : "";
}

export default function MemberSearch({ phone }: { phone: boolean }) {
  const { profile } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const { query, setQuery, results, searching, searchError } = useMemberSearch();
  const btnRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hrefFor = (id: string) => (id === profile?.id ? "/profile" : `/members/${id}`);

  function close(returnFocus = true) {
    setOpen(false);
    setQuery("");
    if (returnFocus) btnRef.current?.focus();
  }

  // Close after navigating.
  useEffect(() => {
    setOpen(false);
    setQuery("");
  }, [pathname, setQuery]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    }
    function outside(e: Event) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close(false);
    }
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const q = query.trim();
  const tooShort = q.length < MIN_QUERY;

  return (
    <div className="ms-wrap" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className="app-bell ms-btn"
        aria-label="Find a member"
        aria-expanded={open}
        aria-controls="member-search-panel"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <SearchIcon />
      </button>
      {open && (
        <div id="member-search-panel" className={"ms-panel" + (phone ? " ms-panel--phone" : "")} role="search">
          <label htmlFor="member-search" className="wa-find__label">
            Find a member
          </label>
          <div className="wa-find__box">
            <SearchIcon />
            <input
              id="member-search"
              ref={inputRef}
              type="search"
              autoComplete="off"
              maxLength={40}
              placeholder="Search by name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button type="button" className="wa-find__clear" aria-label="Clear search" onClick={() => { setQuery(""); inputRef.current?.focus(); }}>
                ×
              </button>
            )}
          </div>
          <div aria-live="polite" className="ms-status">
            {tooShort && <p className="t-body-sm text-muted">Type at least {MIN_QUERY} letters to search.</p>}
            {!tooShort && searchError && <p className="t-body-sm">Search isn't working right now. Please try again in a moment.</p>}
            {!tooShort && !searchError && searching && <p className="t-body-sm text-muted">Searching…</p>}
            {!tooShort && !searchError && !searching && results && results.length === 0 && (
              <p className="t-body-sm text-muted">No members found for “{q}”.</p>
            )}
          </div>
          {!tooShort && !searchError && results && results.length > 0 && (
            <ul className="wa-list ms-results" aria-label="Search results">
              {results.map((p) => (
                <li key={p.id} className="wa-row wa-row--link">
                  <Link to={hrefFor(p.id)} className="wa-row__a" aria-label={`Open ${p.name}'s profile`}>
                    <Avatar person={p} />
                    <span className="wa-row__text">
                      <span className="wa-row__name">{p.name}</span>
                      <span className="wa-row__sub">{subLine(p)}</span>
                    </span>
                    <span className="wa-row__go" aria-hidden="true">View ›</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
