// `nt.auth` and `nt.backup`: another site's account, and the user's own.

import { fetchExport } from "../../api/http";
import { inPanel } from "../../desktop";
import { isoDate } from "../../domain/dates";
import { tr } from "../../i18n";
import { said } from "../../views/plugin-switches";
import { AUTH_REDIRECT } from "../api";
import { signIn } from "../auth";
import { type CallsOf, asked, denied, Refused, text } from "./asking";

/** Each plugin's sign-in waited on, by user and plugin: a new one ends the last. */
const signing = new Map<string, AbortController>();

/** Each plugin's backup under way, by user and plugin. */
const backingUp = new Set<string>();

/** Whether a plugin connecting to `network` reaches `host`, as its frame's content security policy lets it. */
const reaches = (network: string[], host: string) =>
  network.some((site) => site === "*" || site === host || (site.startsWith("*.") && host.endsWith(site.slice(1))));

/** `s` as an address, `null` when it isn't one. */
function address(s: string): URL | null {
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

export const accountCalls = {
  "auth.signIn": async ({ plugin, m, at, user, signal, confirm, live }, args) => {
    if (at.place === "background") throw new Refused("unsupported", tr("后台无法登录其他网站"));
    // Only the main window hears the sign-in coming back (`nexttodo://oauth`, desktop.ts).
    if (inPanel) throw new Refused("unsupported", tr("仅可在主窗口中登录其他网站"));
    const url = address(text(args[0], 8000));
    if (url?.protocol !== "https:") throw new Refused("invalid", tr("登录页须为 https 网址"));
    if (!reaches(m.network ?? [], url.hostname)) throw new Refused("invalid", tr("登录页的网站须在 network 中"));
    if (url.searchParams.get("redirect_uri") !== AUTH_REDIRECT) throw new Refused("invalid", tr("redirect_uri 须为 nt.auth.redirect"));
    // Asking again ends the last one at once, declined or not.
    const mine = `${user.id} ${plugin.id}`;
    signing.get(mine)?.abort();
    const stop = new AbortController();
    signing.set(mine, stop);
    const ended = () => stop.abort();
    signal.addEventListener("abort", ended);
    try {
      const agreed = await confirm({ title: tr("登录其他网站？"), body: tr("“{{name}}”请求登录 {{site}} 上的账号", { name: said(m.name), site: url.hostname }), ok: tr("继续") });
      if (!agreed || stop.signal.aborted || !live()) return null;
      return await signIn(url, stop.signal);
    } finally {
      signal.removeEventListener("abort", ended);
      if (signing.get(mine) === stop) signing.delete(mine);
    }
  },
  backup: async ({ plugin, user, may }) => {
    if (!may("backup")) throw denied("backup");
    if (plugin.scope) throw new Refused("forbidden", tr("限定了范围的插件无法读取备份"));
    // Its backup is made by the app's native part, not by the server (docs/local/backup.md#备份); the devices
    // paired with such a computer use its account too.
    if (user.local) throw new Refused("unsupported", tr("本机模式中无法读取备份"));
    const mine = `${user.id} ${plugin.id}`;
    if (backingUp.has(mine)) throw new Refused("too_fast", tr("插件上一次读取的备份尚未完成"));
    backingUp.add(mine);
    try {
      return await asked(tr("读取备份"), fetchExport(isoDate(new Date())));
    } finally {
      backingUp.delete(mine);
    }
  },
} satisfies CallsOf;
