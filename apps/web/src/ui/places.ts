// Where each page of the phone layout was left, as long as the app runs, to open again there (docs/ui.md#布局).

import { createContext, type RefObject, useContext, useEffect, useState } from "react";
import { useLocation } from "wouter";

/** How far the page at an address is scrolled, once it is, and how many rows each of its lists has drawn, by its name,
 * which that takes. */
export interface Place {
  top?: number;
  drawn?: Record<string, number>;
}

/** By address; none on a computer, whose pages open at their top. */
export const PlacesContext = createContext<RefObject<Map<string, Place>> | null>(null);

/** Keeps `now` of the page at `location`. */
export function keepPlace(places: Map<string, Place>, location: string, now: Place) {
  const was = places.get(location);
  places.set(location, { ...was, ...now, drawn: { ...was?.drawn, ...now.drawn } });
}

/** How many rows list `name` of the page draws of all it has: `step` at first, or as many as when the page was left;
 * without a name, not kept, as in a dialog. */
export function useDrawn(step: number, name?: string) {
  const places = useContext(PlacesContext);
  const [location] = useLocation();
  const [drawn, setDrawn] = useState(() => Math.max(step, (name && places?.current.get(location)?.drawn?.[name]) || 0));
  useEffect(() => {
    if (places && name) keepPlace(places.current, location, { drawn: { [name]: drawn } });
  }, [places, location, name, drawn]);
  return [drawn, setDrawn] as const;
}
