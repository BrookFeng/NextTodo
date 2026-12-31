// What a plugin's card says at a time (docs/design/plugins/runtime.md#卡片), wherever it is drawn: a plugin's frame has this too.

import type { CardFace } from "../api/types/CardFace";
import type { LaterCard } from "../api/types/LaterCard";

/** What `card` says at `now`, in milliseconds since 1970: the last of what it says `later` whose time has come, or as it is; and when it
 * says something else next, if it does. */
export function faceAt(card: CardFace & { later?: LaterCard[] }, now: number): { face: CardFace; until?: number } {
  const later = card.later ?? [];
  const come = later.filter((l) => l.at <= now).length;
  return { face: come ? later[come - 1] : card, until: later[come]?.at };
}
