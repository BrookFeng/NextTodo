// What each plugin's background is told of its badges and cards: clicks on an element with `data-action` in their HTML
// (docs/design/plugins/runtime.md#事项上的内容, #卡片), and its cards being out of date. Kept on this device for a moment, the
// background running in another window maybe, the main one for the menu bar panel and the desktop widgets; and what went wrong
// told back, for the window tapped in to say.

import { useSyncExternalStore } from "react";
import type { PluginId } from "../api/types/PluginId";
import { tr } from "../i18n";
import { forgetOf, forgetOthers, keptEach } from "../kept";
import type { Events } from "./api";

type Of = "badge.action" | "card.action" | "card.refresh";
/** An event of the plugins' interface, with what it says. */
export type Said = { [E in Of]: { event: E; value: Events[E] } }[Of];
type Told = Said & { plugin: PluginId; at: number; until?: number };

const PREFIX = "plugin-told:";
/** How long one waits for the background: the user waits on it, and nothing should come of it much later. */
const WAIT_MS = 30_000;
/** How long the background has for one. */
const HEAR_MS = 10_000;
/** What is said of one that takes longer. */
export const LATE = tr("插件没有及时完成");

const key = (t: Told) => `${t.plugin}:${t.at}:${t.event}:${JSON.stringify(t.value)}`;
const kept = keptEach<Told>(PREFIX, key);
const waits = (t: Told) => Date.now() < (t.until ?? t.at + WAIT_MS);
/** When the last was told in this page: each is later, for two alike in the same millisecond to be two. */
let latest = 0;

/** Those told in this page, each with whom to tell once a background is done with it, or what went wrong. */
const going = new Map<string, (error?: string) => void>();
/** The windows, telling each other of those done with. */
const windows = new BroadcastChannel("nexttodo.told");

/** Nothing more comes of the one with this key, `of`, with what went wrong in it, if anything did. */
interface Over {
  of: string;
  error?: string;
}

function over({ of, error }: Over) {
  going.get(of)?.(error);
  going.delete(of);
}
windows.onmessage = ({ data }: MessageEvent<Over>) => over(data);

function ended(t: Told, error?: string) {
  const o: Over = { of: key(t), error };
  over(o);
  windows.postMessage(o);
}

/** The plugins told something in this page: those whose backgrounds a page with no window runs. */
let told: ReadonlySet<PluginId> = new Set();
const watchers = new Set<() => void>();
const watch = (f: () => void) => {
  watchers.add(f);
  return () => watchers.delete(f);
};
export const useTold = () => useSyncExternalStore(watch, () => told);

/** Tells `plugin`'s background, in whichever window it runs, but not once it is `until`, in milliseconds since 1970: nobody waits for it by
 * then. Settles once that is done with it, on what went wrong, if anything did. */
export function tell(user: string, plugin: PluginId, said: Said, until?: number): Promise<string | undefined> {
  if (!told.has(plugin)) {
    told = new Set([...told, plugin]);
    for (const f of watchers) f();
  }
  for (const t of kept.all(user).filter((t) => !waits(t))) {
    kept.drop(user, t);
    ended(t);
  }
  const t = { ...said, plugin, at: (latest = Math.max(Date.now(), latest + 1)), ...(until && { until }) };
  return new Promise((done) => {
    going.set(key(t), done);
    kept.put(user, t);
  });
}

/** Has plugin `plugin`'s background hear what waits for it while it `hears`, by `say`, one at a time: the `next` once it has
 * `heard` the last, or what went `error` in that, or has had long enough to, as what comes of one often counts on from what the one
 * before left. */
export function telling(user: string, plugin: PluginId, hears: () => boolean, say: (said: Said, id: number) => void) {
  let last = 0;
  let done: ((error?: string) => void) | undefined;
  const next = () => {
    if (done || !hears()) return;
    const [t] = kept.all(user).filter((t) => t.plugin === plugin && waits(t)).sort((a, b) => a.at - b.at);
    if (!t) return;
    const slow = setTimeout(() => done?.(LATE), HEAR_MS);
    done = (error) => {
      clearTimeout(slow);
      done = undefined;
      ended(t, error);
      next();
    };
    // Not before: what is kept changing, `next` is called again at once (`onTold`).
    kept.drop(user, t);
    say({ event: t.event, value: t.value } as Said, ++last);
  };
  return { next, heard: (id: number, error?: string) => id === last && done?.(error) };
}

/** Calls `f` as more is told, here or in another window; returns how to stop. */
export const onTold = kept.on;

export const forgetTold = (user: string) => forgetOf(PREFIX, user);

export const forgetOtherTold = (users: string[]) => forgetOthers(PREFIX, users);
