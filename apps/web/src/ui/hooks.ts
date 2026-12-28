import { type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { inPanel } from "../desktop";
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
/** Whether the page is in sight: not while its window is hidden or minimized (desktop: seen.rs). */
export const useInSight = () =>
  useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
    () => !document.hidden,
  );

/** A window as wide as the desktop layout takes, on a phone, turned too, as three columns: room for more
 * side by side, in the panel or a widget too. As it was while a dialog is open (`useHeldLayout`). */
export const useWideWindow = () => useSyncExternalStore(onWidth, isWideWindow);
const wideWindow = () => across(phoneScreen() ? 1000 : 640);
const isWideWindow = () => held ?? matchMedia(wideWindow()).matches;
/** By the window's size, not the query, which is another on the other screen of a phone that folds. */
function onWidth(onChange: () => void) {
  addEventListener("resize", onChange);
  released.add(onChange);
  return () => {
    removeEventListener("resize", onChange);
    released.delete(onChange);
  };
}

/** Whether the window was wide as the first of the `dialogs` open was: none open, `null`. */
let held: boolean | null = null;
let dialogs = 0;
const released = new Set<() => void>();
/** Keeps the layout as it is while a dialog is open, a phone unfolded say: with the other layout it would go, and what is being set
 * in it. One in another's place keeps it on. */
export function useHeldLayout() {
  useLayoutEffect(() => {
    dialogs++;
    held ??= matchMedia(wideWindow()).matches;
    return () => {
      dialogs--;
      queueMicrotask(() => {
        if (dialogs || held === null) return;
        held = null;
        for (const onChange of released) onChange();
      });
    };
  }, []);
}
/** The desktop layout, in a wide window; never in the panel or a widget, which have the phone's however
 * wide they are. */
export function useWide() {
  const wide = useWideWindow();
  return wide && !inPanel;
}
/** `useWide`'s, read once. */
export const isWide = () => !inPanel && isWideWindow();
/** The desktop layout's details in a column of their own, not over the middle. */
export const useThreeColumns = () => useMedia(across(1000));

/** For a value of `d` picked in one go, typed bit by bit or turned to, that others follow: each time by `d` as before the first, `d` having
 * changed by nothing else since. The others follow what it comes to, not what it passes on the way. */
export function usePicks<T>(d: T, change: (f: (d: T) => T) => void): (pick: (d: T) => T) => void {
  const last = useRef<{ was: T; now: T } | null>(null);
  return (pick) => {
    const was = last.current?.now === d ? last.current.was : d;
    const now = pick(was);
    last.current = { was, now };
    change(() => now);
  };
}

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

/** Whether `el` has come near the screen, as it is scrolled to; once it has, it stays so. */
export function useNear(el: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "300px" });
    seen.observe(el.current!);
    return () => seen.disconnect();
  }, [el, near]);
  return near;
}
