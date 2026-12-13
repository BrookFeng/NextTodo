import { useEffect, useState, useSyncExternalStore } from "react";
import { textScale } from "../text-scale";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = matchMedia(query);
      m.addEventListener("change", onChange);
      return () => m.removeEventListener("change", onChange);
    },
    () => matchMedia(query).matches,
  );
}

/** A width the layout changes at, wider as the system enlarges text (docs/ui.md#布局). */
const across = (px: number) => `(min-width: ${px * textScale()}px)`;
/** A phone's screen, however it is turned: its short side under 480. */
const phoneScreen = () => Math.min(screen.width, screen.height) < 480;
/** The desktop layout: on a phone, turned too, only as wide as three columns take. */
export const useWide = () => useMedia(across(phoneScreen() ? 1000 : 640));
/** The desktop layout's details in a column of their own, not over the middle. */
export const useThreeColumns = () => useMedia(across(1000));

/** The current time, updated as each minute starts, for labels like “今天” and “3 分钟前”, and a due written
 * as 5分钟后. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000));
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}
