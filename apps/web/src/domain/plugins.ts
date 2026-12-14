// Where plugins are turned on (docs/design/plugins.md#启用和设备), as crates/core/src/model/plugin.rs has it, and what each sees and changes of the user's todos.

import type { BuiltIn } from "../api/types/BuiltIn";
import type { Device } from "../api/types/Device";
import type { DeviceId } from "../api/types/DeviceId";
import type { DeviceKind } from "../api/types/DeviceKind";
import type { Enabled } from "../api/types/Enabled";
import type { EnabledKind } from "../api/types/EnabledKind";
import type { Manifest } from "../api/types/Manifest";
import type { Plugin } from "../api/types/Plugin";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { PluginId } from "../api/types/PluginId";
import type { TaskId } from "../api/types/TaskId";
import type { Base } from "./apply";

/** Where each built-in plugin is on until the user says otherwise, as `BuiltIn::default_on`; those the
 * server runs are on for all devices or none (`BuiltIn::on_server`). In the order the 插件 page lists them. */
export const BUILT_INS: Record<BuiltIn, { on: Enabled; server?: true }> = {
  calendar: { on: "all" },
  lunar: { on: "all" },
  holidays: { on: "all" },
  countdown: { on: "none" },
  ai: { on: "all" },
  daily_summary: { on: "none" },
  attachments: { on: "all" },
  ical: { on: "all", server: true },
  push: { on: "all", server: true },
};

/** Where a plugin is turned on once installed, unless said, as `Manifest::default_on`: on the devices it is
 * made for; nowhere when it should be on one alone, not knowing which. */
export function defaultOn(m: Manifest): EnabledKind {
  if (m.one_device) return "none";
  const [phone, computer] = [m.screens.includes("phone"), m.screens.includes("computer")];
  return phone && !computer ? "phones" : computer && !phone ? "computers" : "all";
}

export const builtIn = (id: PluginId): BuiltIn | undefined => (Object.hasOwn(BUILT_INS, id) ? (id as BuiltIn) : undefined);

/** Where built-in plugin `b` is turned on, of the user's `plugins`. */
export const builtInOn = (plugins: readonly Plugin[], b: BuiltIn): Enabled => plugins.find((p) => p.id === b)?.on ?? BUILT_INS[b].on;

/** How a plugin is turned on: where; whether the server runs it, for all devices or none; whether, turned on
 * from nowhere, it goes on the one turning it on alone. */
export interface Enabling {
  on: Enabled;
  server?: boolean;
  single?: boolean;
}

/** How plugin `id`, built in or one of the user's `plugins`, is turned on. */
export function enabling(plugins: readonly Plugin[], id: PluginId): Enabling {
  const b = builtIn(id);
  if (b) return { on: builtInOn(plugins, b), server: BUILT_INS[b].server, single: b === "daily_summary" };
  const p = plugins.find((p) => p.id === id);
  return { on: p?.on ?? "none", single: p?.package?.manifest.one_device };
}

/** Whether `on` takes in device `id`, a `kind`. */
export function covers(on: Enabled, id: DeviceId, kind: DeviceKind): boolean {
  if (Array.isArray(on)) return on.includes(id);
  return on === "all" || (on === "phones" && kind === "phone") || (on === "computers" && kind === "computer");
}

/** Where a plugin, turned on as `e` says, is on once turned on (`here`) or off on device `me`, a `kind`, of the
 * user's `devices` (docs/ui/settings.md#插件): there too, or not, the others as they were; all devices once it
 * is on every one. */
export function turned({ on, server, single }: Enabling, me: DeviceId, kind: DeviceKind, devices: readonly Device[], here: boolean): Enabled {
  if (server) return here ? "all" : "none";
  if (covers(on, me, kind) === here) return on;
  if (here && on === "none") return single ? [me] : "all";
  const others = devices.filter((d) => d.id !== me && covers(on, d.id, d.kind)).map((d) => d.id);
  const ids = here ? [...others, me] : others;
  if (!ids.length) return "none";
  return here && devices.every((d) => ids.includes(d.id)) ? "all" : ids.sort();
}

/** What plugin `plugin` sees of `s`: its own folders and all in them, and with `read` all the rest but
 * other plugins' hidden folders (docs/design/plugins.md#插件的文件夹). */
export function seenBy<S extends Base>(s: S, plugin: PluginId, read: boolean): S {
  const below = (roots: FolderId[]) => {
    const all = new Set(roots);
    for (const id of all) for (const f of s.folders) if (f.parent_id === id) all.add(f.id);
    return all;
  };
  const theirs = below(s.folders.filter((f) => f.plugin?.access === "hidden" && f.plugin.id !== plugin).map((f) => f.id));
  const own = below(s.folders.filter((f) => f.plugin?.id === plugin).map((f) => f.id));
  const kept = (f: FolderId | null) => (f === null ? read : !theirs.has(f) && (read || own.has(f)));
  const tasks = new Set(s.tasks.filter((t) => kept(t.folder_id)).map((t) => t.id));
  const shares = s.shares.filter((sh) => kept(sh.folder_id));
  return {
    ...s,
    folders: s.folders.filter((f) => kept(f.id)),
    tasks: s.tasks.filter((t) => tasks.has(t.id)),
    dependencies: s.dependencies.filter((d) => tasks.has(d.before) && tasks.has(d.after)),
    completions: s.completions.filter((c) => tasks.has(c.task_id)),
    attachments: s.attachments.filter((a) => a.task_id !== null && tasks.has(a.task_id)),
    plugin_badges: s.plugin_badges.filter((b) => tasks.has(b.task)),
    reminder_handles: s.reminder_handles.filter((h) => tasks.has(h.task)),
    shares,
    people: read ? s.people : s.people.filter((p) => shares.some((sh) => sh.owner === p.id || sh.members.includes(p.id))),
  };
}

/** Whether `ops` change nothing but plugin `plugin`'s own folders and what is in them, which it may
 * without `write` (docs/design/plugins.md#插件的文件夹); folders it makes its own on the way count. */
export function onlyOwn(ops: readonly Op[], s: Base, plugin: PluginId): boolean {
  const parent = new Map(s.folders.map((f) => [f.id, f.parent_id]));
  const own = new Set(s.folders.filter((f) => f.plugin?.id === plugin).map((f) => f.id));
  const folderOf = new Map(s.tasks.map((t) => [t.id, t.folder_id]));
  const ownFolder = (f: FolderId | null | undefined) => {
    for (let cur = f ?? null; cur !== null; cur = parent.get(cur) ?? null) if (own.has(cur)) return true;
    return false;
  };
  const ownTask = (t: TaskId) => folderOf.has(t) && ownFolder(folderOf.get(t));
  return ops.every((op) => {
    switch (op.op) {
      case "folder.create": {
        const ok = (op.parent_id ?? null) === null ? op.access !== undefined : ownFolder(op.parent_id);
        parent.set(op.id, op.parent_id ?? null);
        if (ok && op.access) own.add(op.id);
        return ok;
      }
      case "folder.update":
        return ownFolder(op.id) && (op.parent_id === undefined || ownFolder(op.parent_id) || (op.parent_id === null && own.has(op.id)));
      case "folder.delete":
        return ownFolder(op.id);
      case "task.create":
        folderOf.set(op.id, op.folder_id ?? null);
        return ownFolder(op.folder_id);
      case "task.update":
        return ownTask(op.id) && (op.folder_id === undefined || ownFolder(op.folder_id));
      case "task.drop":
      case "task.delete":
        return ownTask(op.id);
      case "completion.update":
      case "completion.delete":
      case "completion.restore":
      case "completion.undo":
        return ownTask(op.task_id);
      case "dep.add":
      case "dep.remove":
        return ownTask(op.before) && ownTask(op.after);
      default:
        return false;
    }
  });
}
