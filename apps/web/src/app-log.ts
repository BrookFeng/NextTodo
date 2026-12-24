// What the pages give the app's log, the desktop's (docs/desktop.md#日志) or a phone's (docs/android.md#运行日志): `PageLog`s
// only, which can't hold what the user wrote; and on the desktop a heart beat while in sight, which the app logs a page held
// up by. Nothing in a browser.

import { ApiError, app, phoneApp } from "./api/http";
import type { CodeAt } from "./api/types/CodeAt";
import type { FailureKind } from "./api/types/FailureKind";
import type { PageLog } from "./api/types/PageLog";
import { NextTodo, invoke } from "./native";

const desktop = app === "desktop";
/** How often a page in sight tells it runs: the app takes 15 s without for held up (src/log/watch.rs). */
const BEAT_MS = 5000;
/** A task holding the page up longer is logged. */
const BUSY_MS = 1000;

/** The log failed once: it stops, or each failure, logged, would bring another. */
let broken = false;
const send = (give: () => Promise<void>) => {
  if (broken) return;
  void give().catch((e: unknown) => {
    broken = true;
    throw e;
  });
};

export function appLog(log: PageLog) {
  if (desktop) send(() => invoke("page_log", { log }));
  else if (phoneApp) send(() => NextTodo.log({ log: JSON.stringify(log) }));
}

const kindOf = (e: unknown): FailureKind => {
  if (e instanceof ApiError) return "api";
  if (e instanceof DOMException) return e.name === "QuotaExceededError" ? "quota" : "dom";
  if (e instanceof TypeError) return "type";
  if (e instanceof RangeError) return "range";
  if (e instanceof ReferenceError) return "reference";
  if (e instanceof SyntaxError) return "syntax";
  return e instanceof Error ? "other" : "not_error";
};

/** A frame of a stack: `at f (url:1:2)` or `at async url:1:2` in Chromium, `f@url:1:2` in WebKit. */
const FRAME = /(?:^ +at (?:.*[( ])?|@)(\S+?):(\d+):(\d+)\)?$/gm;

/** The innermost places of `e`'s stack in the app's own files, by their names. Not what it says, which Chromium's
 * stack starts with. */
function placesOf(e: unknown): CodeAt[] {
  if (!(e instanceof Error)) return [];
  const stack = e.stack ?? "";
  const frames = stack.startsWith(String(e)) ? stack.slice(String(e).length) : stack;
  return [...frames.matchAll(FRAME)]
    .filter(([, url]) => url.startsWith(`${location.origin}/`))
    .slice(0, 5)
    .map(([, url, line, column]) => ({ file: url.slice(url.lastIndexOf("/") + 1), line: Number(line), column: Number(column) }));
}

/** A failure nothing on its way handled: its kind and where, not what it says. */
export const logFailure = (e: unknown) => appLog({ kind: "failed", error: kindOf(e), at: placesOf(e) });

/** On the desktop, beats while in sight; in any app, logs tasks that hold the page up long, where the platform tells of them (not
 * WebKit). */
export function startAppLog() {
  if (app === null) return;
  if (desktop) {
    const beat = () => send(() => invoke("page_alive", { seen: !document.hidden }));
    beat();
    document.addEventListener("visibilitychange", beat);
    setInterval(() => !document.hidden && beat(), BEAT_MS);
  }
  if (!PerformanceObserver.supportedEntryTypes.includes("longtask")) return;
  new PerformanceObserver((list) => {
    for (const task of list.getEntries()) if (task.duration > BUSY_MS) appLog({ kind: "busy", ms: Math.round(task.duration) });
  }).observe({ type: "longtask" });
}
