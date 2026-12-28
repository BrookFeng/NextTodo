// How high an hour of the calendar's time grid is (docs/ui/calendar.md): from half to twice as usual, kept on this device.
// Two fingers change it, the wheel with Ctrl or ⌘ held, and a trackpad's pinch, which comes as the wheel with Ctrl, or in
// WebKit as gestures of its own; the hour under them stays under them.

import { type RefObject, useEffect } from "react";
import { keep, useKept } from "../kept";
import { haptic } from "../ui/haptics";
import { scrollerOf } from "./drag";

const KEY = "nexttodo.hourZoom";
const [LEAST, MOST] = [0.5, 2];
/** An hour as usual, in rem, as dates.css has it. */
const HOUR = 4;
/** This near what is usual, it is that: put back by hand. */
const NEAR = 0.04;
/** The wheel at rest for so long, it is done. */
const REST_MS = 300;

/** WebKit's, for a trackpad's pinch. */
type GestureEvent = UIEvent & { scale: number; clientY: number };

export const hourHigh = (zoom: number) => `${HOUR * zoom}rem`;

/** How high an hour is, times what is usual, changed over `grid`, whose hours are down `hours`. */
export function useHourZoom(grid: RefObject<HTMLElement | null>, hours: RefObject<HTMLElement | null>): number {
  const [kept] = useKept(KEY);
  useEffect(() => {
    const el = grid.current!;
    const scroller = scrollerOf(el);
    /** While it goes on: `zoom` as asked for and `now` as shown, and what it is from, the hour held and how far apart the
     * fingers were. */
    let l: { zoom: number; now: number; from: number; hour: number; apart: number } | null = null;
    let resting: ReturnType<typeof setTimeout> | undefined;
    const begin = (y: number, apart = 0) => {
      const now = l?.now ?? Number(localStorage.getItem(KEY) ?? 1);
      const box = hours.current!.getBoundingClientRect();
      l = { zoom: l?.zoom ?? now, now, from: now, hour: (y - box.top) / box.height, apart };
    };
    const set = (zoom: number, y: number) => {
      const s = l!;
      s.zoom = Math.min(MOST, Math.max(LEAST, zoom));
      const now = Math.abs(s.zoom - 1) < NEAR ? 1 : s.zoom;
      if (now === 1 && s.now !== 1) haptic("tick");
      s.now = now;
      el.style.setProperty("--hour", hourHigh(now));
      const box = hours.current!.getBoundingClientRect();
      scroller.scrollTop += box.top + s.hour * box.height - y;
    };
    const end = () => {
      clearTimeout(resting);
      if (l) keep(KEY, l.now === 1 ? null : String(l.now));
      l = null;
    };
    const apart = ([a, b]: TouchList) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const middle = ([a, b]: TouchList) => (a.clientY + b.clientY) / 2;
    // Where it is put is by the hours as they are.
    const dragged = () => el.querySelector("[data-lifted], .tg-drop") !== null;
    const touchStart = (e: TouchEvent) => {
      end();
      // Nor the page's own zoom, nor its scroll.
      if (e.touches.length !== 2 || !e.cancelable || dragged()) return;
      e.preventDefault();
      begin(middle(e.touches), apart(e.touches));
    };
    const touchMove = (e: TouchEvent) => {
      if (!l?.apart || e.touches.length !== 2) return;
      e.preventDefault();
      set((l.from * apart(e.touches)) / l.apart, middle(e.touches));
    };
    const touchEnd = () => l?.apart && end();
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (dragged()) return;
      begin(e.clientY);
      // A mouse's wheel goes in steps far larger than a trackpad's pinch, in Firefox counted in lines.
      const by = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
      set(l!.zoom * Math.exp(-Math.min(20, Math.max(-20, by)) / 100), e.clientY);
      clearTimeout(resting);
      resting = setTimeout(end, REST_MS);
    };
    // On an iPhone they come with the fingers' own.
    const gesture = (e: Event) => {
      if (l?.apart) return;
      e.preventDefault();
      const { scale, clientY } = e as GestureEvent;
      if (e.type === "gesturestart") return void (dragged() || begin(clientY));
      if (l) set(l.from * scale, clientY);
      if (e.type === "gestureend") end();
    };
    const GESTURES = ["gesturestart", "gesturechange", "gestureend"];
    el.addEventListener("touchstart", touchStart, { passive: false });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", touchEnd);
    el.addEventListener("touchcancel", touchEnd);
    el.addEventListener("wheel", wheel, { passive: false });
    for (const g of GESTURES) el.addEventListener(g, gesture);
    return () => {
      end();
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", touchEnd);
      el.removeEventListener("wheel", wheel);
      for (const g of GESTURES) el.removeEventListener(g, gesture);
    };
  }, [grid, hours]);
  return kept === null ? 1 : Number(kept);
}
