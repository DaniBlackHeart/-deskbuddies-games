import PixelIcon from "./PixelIcon";
import type { PixelIconSize } from "./PixelIcon";
import { newsIcon } from "../lib/useWhatsNew";

// A What's new post's icon: one of the locked pixel icons, or the Debbie mark (the smiling computer, with the blush).
export default function NewsIcon({ name, size = 32 }: { name: string; size?: PixelIconSize }) {
  if (name === "debbie-mark") {
    return <img src="/news-icons/debbie-mark.png" alt="" width={size} height={size} style={{ display: "block", imageRendering: "pixelated" }} />;
  }
  return <PixelIcon name={newsIcon(name)} size={size} />;
}
