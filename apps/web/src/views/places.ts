// Where each page of the phone layout was left, as long as the app runs, to open again there (docs/ui.md#布局).

import { createContext, type RefObject, useContext, useEffect, useState } from "react";
import { useLocation } from "wouter";

/** How far the page at an address is scrolled, and how many rows its list has drawn, which that takes. */
export interface Place {
  top: number;
  drawn: number;
}

/** By address; none on a computer, whose pages open at their top. */
export const PlacesContext = createContext<RefObject<Map<string, Place>> | null>(null);

/** Keeps `now` of the page at `location`. */
export function keepPlace(places: Map<string, Place>, location: string, now: Partial<Place>) {
  places.set(location, { ...(places.get(location) ?? { top: 0, drawn: 0 }), ...now });
}

/** How many rows a list draws of all it has: `step` at first, or as many as when its page was left. */
export function useDrawn(step: number) {
  const places = useContext(PlacesContext);
  const [location] = useLocation();
  const [drawn, setDrawn] = useState(() => Math.max(step, places?.current.get(location)?.drawn ?? 0));
  useEffect(() => {
    if (places) keepPlace(places.current, location, { drawn });
  }, [places, location, drawn]);
  return [drawn, setDrawn] as const;
}
