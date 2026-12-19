// The plugins' versions waiting for the user to agree to (docs/ui/settings.md#插件), told of once each on this
// device: by user, all those told of, gone as the user signs out.

import { forgetOthers } from "../kept";

const PREFIX = "toldWaiting:";

const toldOf = (user: string): string[] => JSON.parse(localStorage.getItem(PREFIX + user) ?? "[]");

/** Which of `waiting`, as `plugin@version`, this device has not told `user` of. */
export function untold(user: string, waiting: string[]) {
  const before = toldOf(user);
  return waiting.filter((w) => !before.includes(w));
}

/** Keeps that this device has told `user` of `these`, with those before: a window yet to hear of them, offline say,
 * doesn't make them new again to the others. */
export function told(user: string, these: string[]) {
  if (these.length) localStorage.setItem(PREFIX + user, JSON.stringify([...new Set([...toldOf(user), ...these])]));
}

export const forgetToldWaiting = (user: string) => localStorage.removeItem(PREFIX + user);

export const forgetOtherToldWaiting = (users: string[]) => forgetOthers(PREFIX, users);
