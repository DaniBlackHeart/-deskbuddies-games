import { newsBanner } from "../lib/useWhatsNew";

// The picture on a What's new post (one of six, public/news-banners/). Pixel art, so it is drawn sharp, never smoothed.
// Nothing is drawn if the post has no picture or the key is not on the list.
export default function NewsBanner({ name, className }: { name: string | null | undefined; className?: string }) {
  const b = newsBanner(name);
  if (!b) return null;
  return <img className={"wn-pic" + (className ? ` ${className}` : "")} src={b.src} alt={b.alt} width={1152} height={384} loading="lazy" decoding="async" />;
}
