// A user's data as a copy of it keeps it, and the changes made to it, whatever they are of: each kind of
// thing has its line in `KINDS`.

import type { Completion } from "../api/types/Completion";
import type { Effect } from "../api/types/Effect";
import type { PluginId } from "../api/types/PluginId";
import type { Snapshot } from "../api/types/Snapshot";
import type { TaskId } from "../api/types/TaskId";

/** A user's data as a copy has it: without the settings that go with the account until they are known,
 * from a server too old to keep them say (`prefs.ts`); without the devices from a server too old for the
 * privacy lock's. */
export type Base = Omit<Snapshot, "prefs" | "devices"> & Partial<Pick<Snapshot, "prefs" | "devices">>;

/** The lists a snapshot is of. */
type List = Exclude<keyof Snapshot, "prefs">;
type Item<L extends List> = Snapshot[L][number];

/** A user's data, keyed for changes: each list by what `KINDS` says its things go by. */
export type Data = { [L in Exclude<List, "devices">]: Map<string, Item<L>> } & { devices?: Map<string, Item<"devices">> } & Pick<Base, "prefs">;

// Plugin ids have no spaces.
export const dataKey = (plugin: PluginId, key: string) => `${plugin} ${key}`;
export const badgeKey = (plugin: PluginId, task: TaskId) => `${plugin} ${task}`;
export const markKey = (plugin: PluginId, day: string) => `${plugin} ${day}`;
export const cardKey = (plugin: PluginId, name: string) => `${plugin} ${name}`;
export const depKey = (before: TaskId, after: TaskId) => `${before}>${after}`;
export const completionKey = (c: Pick<Completion, "task_id" | "due" | "again">) => `${c.task_id} ${c.due} ${c.again}`;

interface Kind<L extends List> {
  /** Those of the kind in a snapshot. */
  list: L;
  /** What one goes by among them. */
  key(x: Item<L>): string;
  /** The tasks one is on, seen only as far as they are. */
  tasks?(x: Item<L>): TaskId[];
}

const kind = <L extends List>(list: L, key: (x: Item<L>) => string, tasks?: (x: Item<L>) => TaskId[]): Kind<L> => ({ list, key, tasks });

/** The kinds of things there are, as effects name them. */
export const KINDS = {
  folder: kind("folders", (f) => f.id),
  task: kind("tasks", (t) => t.id),
  dependency: kind("dependencies", (d) => depKey(d.before, d.after), (d) => [d.before, d.after]),
  completion: kind("completions", completionKey, (c) => [c.task_id]),
  attachment: kind("attachments", (a) => a.id, (a) => (a.task_id ? [a.task_id] : [])),
  ai_job: kind("ai_jobs", (j) => j.id),
  share: kind("shares", (s) => s.folder_id),
  person: kind("people", (p) => p.id),
  device: kind("devices", (d) => d.id),
  plugin: kind("plugins", (p) => p.id),
  plugin_data: kind("plugin_data", (d) => dataKey(d.plugin, d.key)),
  plugin_badge: kind("plugin_badges", (b) => badgeKey(b.plugin, b.task), (b) => [b.task]),
  plugin_mark: kind("plugin_marks", (m) => markKey(m.plugin, m.day)),
  plugin_card: kind("plugin_cards", (k) => cardKey(k.plugin, k.name)),
  reminder_handle: kind("reminder_handles", (h) => h.task, (h) => [h.task]),
  next_order: kind("next_order", (p) => p.task, (p) => [p.task]),
} satisfies { [K in Exclude<Effect["kind"], "prefs">]: unknown };

const kinds: readonly Kind<List>[] = Object.values(KINDS);

/** Nothing yet. */
export const emptySnapshot = (): Snapshot => ({
  folders: [],
  tasks: [],
  dependencies: [],
  completions: [],
  attachments: [],
  ai_jobs: [],
  shares: [],
  people: [],
  prefs: {},
  devices: [],
  plugins: [],
  plugin_data: [],
  plugin_badges: [],
  plugin_marks: [],
  plugin_cards: [],
  reminder_handles: [],
  next_order: [],
});

/** What `f` makes of each list, by its name. TypeScript can't tell that each is of its own kind's. */
const eachList = <T>(f: (kind: Kind<List>) => unknown) => Object.fromEntries(kinds.map((k) => [k.list, f(k)])) as T;

export const fromSnapshot = (s: Base): Data => ({
  ...eachList<Omit<Data, "prefs">>(({ list, key }) => s[list] && new Map(s[list].map((x) => [key(x), x]))),
  prefs: s.prefs,
});

export const toSnapshot = (d: Data): Base => ({
  ...eachList<Omit<Base, "prefs">>(({ list }) => d[list] && [...d[list].values()]),
  prefs: d.prefs,
});

export const copy = (d: Data): Data => ({
  ...eachList<Omit<Data, "prefs">>(({ list }) => d[list] && new Map<string, Item<List>>(d[list])),
  prefs: d.prefs,
});

/** `s` with, of the things on tasks, only those all of whose tasks `kept` has. */
export function onTasks<S extends Base>(s: S, kept: (id: TaskId) => boolean): S {
  const lists = kinds.flatMap(({ list, tasks }) => (tasks ? [[list, s[list]!.filter((x) => tasks(x).every(kept))] as const] : []));
  return { ...s, ...Object.fromEntries(lists) };
}

/** The tasks what `e` changed is on. */
export function tasksOf(e: Effect): TaskId[] {
  if (e.kind === "prefs") return [];
  const { tasks }: Kind<List> = KINDS[e.kind];
  return tasks?.((e.after ?? e.before)!) ?? [];
}

/** Sets each changed entity to how the effect left it. */
export function replay(d: Data, effects: Effect[]) {
  for (const e of effects) set(d, e, "after");
}

/** Puts each changed entity back to how it was before, newest change first. */
export function revert(d: Data, effects: Effect[]) {
  for (const e of [...effects].reverse()) set(d, e, "before");
}

export function set(d: Data, e: Effect, side: "before" | "after") {
  if (e.kind === "prefs") {
    d.prefs = e[side];
    return;
  }
  const { list, key }: Kind<List> = KINDS[e.kind];
  const [id, is] = [key((e.before ?? e.after)!), e[side]];
  const items: Map<string, Item<List>> = (d[list] ??= new Map());
  if (is) items.set(id, is);
  else items.delete(id);
}

/** What is in the place of what `e` changed, if anything. */
export function inPlaceOf(d: Data, e: Exclude<Effect, { kind: "prefs" }>): Item<List> | null {
  const { list, key }: Kind<List> = KINDS[e.kind];
  return (d[list] as Map<string, Item<List>> | undefined)?.get(key((e.before ?? e.after)!)) ?? null;
}

/** Equal as data: entities and their fields are plain JSON, their keys in whatever order they were given, as the
 * server compares them. */
export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

const sorted = (_: string, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
