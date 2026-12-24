// Settings kept on this device, which every window showing them follows as they change.

import { useSyncExternalStore } from "react";

const listeners = new Set<(key: string | null) => void>();
/** Whether the window is heard for the others' changes: once for all the listeners, which a long list's rows are
 * thousands of (docs/web.md#长列表). */
let hearing = false;

/** Calls `l` with the key as anything kept on this device changes, here or in another window, `null`
 * when everything was cleared; returns how to stop. */
export function onKept(l: (key: string | null) => void): () => void {
  if (!hearing) {
    hearing = true;
    addEventListener("storage", (e) => {
      for (const f of listeners) f(e.key);
    });
  }
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Keeps `v` under `key`, or nothing for `null`, telling this window; the others hear by `storage`. */
export function keep(key: string, v: string | null) {
  if (localStorage.getItem(key) === v) return;
  if (v === null) localStorage.removeItem(key);
  else localStorage.setItem(key, v);
  for (const l of listeners) l(key);
}

/** What is kept on this device under `key`, and how to keep another value there. */
export function useKept(key: string): [string | null, (v: string) => void] {
  const value = useSyncExternalStore(onKept, () => localStorage.getItem(key));
  return [value, (v) => keep(key, v)];
}

/** A switch kept on this device under `key`, off until turned on, and how to turn it. */
export function useKeptOn(key: string): [boolean, (on: boolean) => void] {
  const [kept, set] = useKept(key);
  return [kept === "on", (on) => set(on ? "on" : "off")];
}

/** The keys starting with `prefix`. */
export const keysFrom = (prefix: string) => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((key) => key.startsWith(prefix));

/** What is kept under `key`; none where another window has just taken it away. */
export function read<T>(key: string): T | undefined {
  const v = localStorage.getItem(key);
  return v === null ? undefined : JSON.parse(v);
}

/** Things kept on this device for each user, each under a key of its own, `prefix`, the user's id, which has no colon,
 * and its `name`: windows adding and taking theirs at once leave each other's alone, which in one list they would undo,
 * each writing it whole as it last had it. */
export function keptEach<T extends K, K = T>(prefix: string, name: (v: K) => string) {
  const under = (user: string) => `${prefix}${user}:`;
  const put = (user: string, v: T) => keep(under(user) + name(v), JSON.stringify(v));
  /** Takes apart the one list they were in till 1.2, before anything else is done with them. */
  const apart = (user: string) => {
    for (const v of read<T[]>(prefix + user) ?? []) put(user, v);
    keep(prefix + user, null);
  };
  return {
    all: (user: string) => (apart(user), keysFrom(under(user)).flatMap((key) => read<T>(key) ?? [])),
    put: (user: string, v: T) => (apart(user), put(user, v)),
    drop: (user: string, v: K) => (apart(user), keep(under(user) + name(v), null)),
    /** Calls `f` as the user's change, here or in another window; returns how to stop. */
    on: (user: string, f: () => void) => onKept((key) => (key === null || key.startsWith(under(user))) && f()),
  };
}

/** Whose what is kept under `key` is, `prefix` being before their id, and a colon after it where they have several. */
const userOf = (prefix: string, key: string) => key.slice(prefix.length).split(":")[0];

/** Deletes what is kept for `user` under `prefix` and their id. */
export function forgetOf(prefix: string, user: string) {
  for (const key of keysFrom(prefix)) if (userOf(prefix, key) === user) localStorage.removeItem(key);
}

/** Deletes what is kept for each user under `prefix` and their id, but for `users`. */
export function forgetOthers(prefix: string, users: string[]) {
  for (const key of keysFrom(prefix)) if (!users.includes(userOf(prefix, key))) localStorage.removeItem(key);
}
