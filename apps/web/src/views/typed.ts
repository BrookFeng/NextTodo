// What is typed in the calendar's quick add bar, which the frame of the time picked shows as it goes (docs/ui/calendar.md): apart from
// what the calendar is drawn by, all of which would be drawn again at each key.

import { useSyncExternalStore } from "react";

let typed: string | null = null;
const changes = new EventTarget();
const onTyped = (f: () => void) => {
  changes.addEventListener("change", f);
  return () => changes.removeEventListener("change", f);
};

/** The text in the bar: "" with none yet and the focus in it, null with neither. */
export const useTyped = () => useSyncExternalStore(onTyped, () => typed);

export function setTyped(text: string | null) {
  if (text === typed) return;
  typed = text;
  changes.dispatchEvent(new Event("change"));
}
