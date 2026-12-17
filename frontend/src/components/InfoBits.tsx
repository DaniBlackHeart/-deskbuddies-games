import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import PixelIcon, { type PixelIconName } from "./PixelIcon";
import BuddySprite from "./BuddySprite";

// Small building blocks for the About Debbie and Privacy and Terms pages, so every section looks like its board
// in the "Debbie footer concept" canvas: plain sections, tan panels, white cards, a callout and two button styles.

export function Sec({ title, tone, children }: { title: ReactNode; tone?: "tan" | "card"; children: ReactNode }) {
  return (
    <section className={"info-sec" + (tone ? ` info-sec--${tone}` : "")}>
      <h2 className="info-h2">{title}</h2>
      {children}
    </section>
  );
}

export function Card({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="info-card">
      {title && <h3 className="info-h3">{title}</h3>}
      {children}
    </div>
  );
}

export function Callout({ children }: { children: ReactNode }) {
  return <div className="info-callout">{children}</div>;
}

export function BtnLink({ to, href, fill, children }: { to?: string; href?: string; fill?: boolean; children: ReactNode }) {
  const cls = "info-btn" + (fill ? " info-btn--fill" : "");
  if (href) return <a className={cls} href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  return <Link className={cls} to={to ?? "/"}>{children}</Link>;
}

/** A small icon beside a word, in the same weight as the text. The icon is decorative; the word is the label. */
export function Inl({ icon, buddy, children }: { icon?: PixelIconName; buddy?: boolean; children: ReactNode }) {
  return (
    <span className="info-inl">
      {buddy ? <BuddySprite id="paper" found size={22} /> : icon ? <PixelIcon name={icon} size={16} /> : null}
      {children}
    </span>
  );
}
