// `nt.notify`.

import type { Manifest } from "../../api/types/Manifest";
import { tr } from "../../i18n";
import type { Notification, NotificationAction } from "../api";
import { can } from "../can";
import { cancel, MOST, schedule, scheduled } from "../notices";
import { type Asking, type CallsOf, Refused, text, wrote } from "./asking";

/** How far ahead a notification can be scheduled; one before now is sent now. */
const AHEAD_MS = 30 * 24 * 3600_000;

/** `v`, a notification's buttons: two at most, each `{action, title}`, its action 1 to 32 characters and given once,
 * its title 1 to 20. */
function noticeActions(v: unknown): NotificationAction[] {
  const fits = (s: unknown, most: number): s is string => typeof s === "string" && s.trim() !== "" && [...s].length <= most && !/[\n\r]/.test(s);
  const given: Partial<Record<keyof NotificationAction, unknown>>[] = Array.isArray(v) ? v : [null];
  const list = given.flatMap((a) => (a && fits(a.action, 32) && fits(a.title, 20) ? [{ action: a.action, title: a.title }] : []));
  if (list.length < given.length || list.length > 2 || new Set(list.map((a) => a.action)).size < list.length)
    throw new Refused("invalid", tr("通知的按钮应为最多两个 {action, title}：action 1 到 32 个字、不重复，title 1 到 20 个字，各一行"));
  return list;
}

/** `v`, the page a notification opens: one of the plugin's, on an item of it. */
function opens(m: Manifest, v: unknown): NonNullable<Notification["open"]> {
  const { page, item } = (v ?? {}) as { page?: unknown; item?: unknown };
  const id = text(page, 100);
  if (!m.pages?.some((p) => p.id === id)) throw new Refused("not_found", tr("plugin.json 中没有通知要打开的页面“{{page}}”", { page: id }));
  return { page: id, ...(item !== undefined && { item: text(item, 64) }) };
}

function checkNotify({ may }: Asking) {
  if (!may("notify")) throw new Refused("forbidden", tr("插件无发送通知的权限"));
  if (!can.notify) throw new Refused("unsupported", tr("这台设备无法发送通知"));
}

export const notifyCalls = {
  "notify.list": (cx) => {
    checkNotify(cx);
    return scheduled(cx.user.id, cx.plugin.id, cx.k.generation);
  },
  "notify.cancel": async (cx, args) => {
    checkNotify(cx);
    cx.writing();
    const id = text(args[0], 64);
    await wrote(cx.plugin.id);
    if (cx.signal.aborted) throw cx.signal.reason;
    if (!cx.live()) return;
    return cancel(cx.user.id, cx.plugin.id, id);
  },
  "notify.schedule": async (cx, args) => {
    checkNotify(cx);
    cx.writing();
    const { plugin, k, m, user, live, signal } = cx;
    const n = (args[0] ?? {}) as Partial<Record<keyof Notification, unknown>>;
    const [id, title] = [text(n.id, 64), text(n.title, 100)];
    const body = n.body === undefined || n.body === "" ? "" : text(n.body, 500);
    const actions = n.actions === undefined ? undefined : noticeActions(n.actions);
    if (actions?.length && !m.background) throw new Refused("invalid", tr("带按钮的通知要有后台：点按钮时交给后台"));
    for (const [name, v] of [["card", n.card], ["window", n.window]] as const)
      if (v !== undefined && typeof v !== "boolean") throw new Refused("invalid", tr("{{name}} 应为 true 或 false", { name }));
    const open = n.open === undefined ? undefined : opens(m, n.open);
    const now = Date.now();
    if (typeof n.at !== "number" || !Number.isInteger(n.at) || n.at > now + AHEAD_MS) throw new Refused("invalid", tr("时间应为 30 天以内的 Unix 毫秒"));
    await wrote(plugin.id);
    if (signal.aborted) throw signal.reason;
    if (!live()) return;
    const notice = { plugin: plugin.id, generation: k.generation, id, at: n.at, title, body, ...(actions?.length && { actions }), ...(n.card === false && { card: false as const }), ...(n.window === true && { window: true as const }), ...(open && { open }) };
    if (!schedule(user.id, notice))
      throw new Refused("invalid", tr("每个插件最多排队 {{count}} 条通知", { count: MOST }));
  },
} satisfies CallsOf;
