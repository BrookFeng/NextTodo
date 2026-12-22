// Chinese found by its pinyin (docs/design.md#搜索), the web app's own: agents write what they look for.

import { PINYIN } from "./pinyin-table";

let kept: Map<string, string[]> | undefined;
/** How a character is read, each way. */
function readings(c: string): string[] {
  if (!kept) {
    kept = new Map();
    for (const line of PINYIN.split("\n")) {
      const [reading, chars] = line.split(" ");
      for (const c of chars) kept.set(c, [...(kept.get(c) ?? []), reading]);
    }
  }
  return kept.get(c) ?? [];
}

/** Whether some of `text` is read as `typed`, both in lower case: two letters or more, one alone being the start of
 * something in nearly any text. Each character by its whole pinyin or the first letter of it, the last by as much of
 * it as is typed; letters and digits as they are, spaces skipped. */
export function readsAs(text: string, typed: string): boolean {
  if (!/^[a-z0-9]{2,}$/.test(typed) || !/[a-z]/.test(typed)) return false;
  // How much of `typed` the characters up to the one at hand are read as, each way: every one can be the first.
  let read = new Set<number>();
  for (const c of text) {
    if (c === " ") continue;
    const next = new Set<number>();
    for (const n of read.add(0)) {
      if (c === typed[n]) next.add(n + 1);
      for (const r of readings(c)) {
        if (r.startsWith(typed.slice(n))) return true;
        if (typed.startsWith(r, n)) next.add(n + r.length);
        if (typed[n] === r[0]) next.add(n + 1);
      }
    }
    if (next.has(typed.length)) return true;
    read = next;
  }
  return false;
}
