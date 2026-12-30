import { navigate } from "wouter/use-browser-location";
import { app, beside, inCard } from "../api/http";
import { App } from "../capacitor";
import { day as parseDay, isoDate } from "../domain/dates";
import { NextTodo } from "../native";
import { signedIn } from "../plugins/auth";
import { tooOld } from "../server-update";
import { back } from "../ui/back";
import { shortcutUrl } from "../plugins/shortcuts";
import { session } from "./session";

/** Opens what a notification or a widget points at: `nexttodo://task/<id>`, `nexttodo://home`, a plugin, as its card
 * does, `nexttodo://plugin/<id>`, or a button of it a page of the plugin's, `?page=<id>&item=<item>`; the window of a plugin's
 * shortcut over the page shown, `nexttodo://shortcut/<plugin>/<id>`, on an item of its own with `?item=<item>`;
 * `nexttodo://calendar`, or its month, week or time grid on a day, `nexttodo://calendar/time/2026-11-26`,
 * with the add box focused to add to it, at an hour of the time grid too,
 * `nexttodo://calendar/time/2026-11-26?add&at=09:00`; or
 * the quick add card, `nexttodo://page/<path>`, another page; or in the HarmonyOS app, another app's
 * share, `nexttodo://shared`, into what is next's add box; or a plugin's sign-in on another site coming
 * back, `nexttodo://oauth?…` (docs/design/plugins/runtime.md#登录别的网站). */
function open(url: string) {
  const [, kind, id] = /^nexttodo:\/\/(task|plugin|shortcut|home|calendar|page|shared|oauth)\/?(.*)$/.exec(url) ?? [];
  if (kind === "oauth") signedIn(new URL(url).searchParams);
  else if (kind === "task") navigate(`/?open=${id}`);
  else if (kind === "plugin") navigate(`/?plugin=${id.replace("?", "&")}`);
  else if (kind === "shortcut") {
    const [, plugin, shortcut, on] = /^(.+)\/([^/?]+)(\?.*)?$/.exec(id) ?? [];
    const item = new URLSearchParams(on).get("item") ?? undefined;
    if (plugin) navigate(shortcutUrl(window.location.pathname, { plugin, shortcut, item }), { replace: true });
  } else if (kind === "home") navigate("/");
  else if (kind === "shared") navigate("/?add&shared");
  else if (kind === "calendar") {
    const [, view, on, add, at] = /^(time|month|week)?\/?(\d{4}-\d{2}-\d{2})?(\?add(?:&at=(\d{2}:\d{2}))?)?$/.exec(id) ?? [];
    // A day there is, from another app too.
    const day = on && isoDate(parseDay(on)) === on ? `&on=${on}` : "";
    navigate(view ? `/calendar?view=${view}${day}${add ? "&add" : ""}${at ? `&at=${at}` : ""}` : "/calendar");
  } else if (kind === "page") navigate(`/${id}`);
}

/** Listens for taps on notifications and the widget, and for Android's back button. The plugin keeps
 * the tap that started the app until there is a listener. */
export async function listen() {
  await Promise.all([
    App.addListener("appUrlOpen", (e) => open(e.url)),
    App.addListener("backButton", () => {
      // The quick add card's page closes it with a step of its own, once what was added is saved.
      if (!back()) void (inCard ? NextTodo.closeCard() : App.minimizeApp());
    }),
  ]);
  if (app === "android" && !beside) answerPings();
}

/** Answers the app asking whether this page runs (docs/android.md#停住的页面): in a task of its own, which waits while the page
 * is stopped, though what the app calls in it runs then too. Not with no session to do what it is asked for in, nor with the server
 * too old for the app, all that this page shows then. */
function answerPings() {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => session() && !tooOld() && void NextTodo.pong();
  void NextTodo.addListener("ping", () => port2.postMessage(null));
}
