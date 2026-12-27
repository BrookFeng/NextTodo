// Pages opened from outside them, by the sidebar, a card, the panel or a reminder: the history has when for each, telling the page
// already shown that it was opened again, and one gone back to that it wasn't.

import { useHistoryState } from "wouter/use-browser-location";

interface Opened {
  opened?: number;
}

let last = 0;

/** How to `navigate` to a page opened so: each later than the one before, though the clock be set back in between. */
export function anew(): { state: Required<Opened> } {
  last = Math.max(Date.now(), last + 1, ((history.state as Opened | null)?.opened ?? 0) + 1);
  return { state: { opened: last } };
}

/** When the page shown was opened so, if it was. */
export const useOpened = () => useHistoryState<Opened | null>()?.opened;
