// What plugins' cards in Android's widgets want of the page (docs/android/widgets.md#卡片上的按钮): their plugins' backgrounds
// to do as a button tapped says or to bring the cards up to date, a task marked done, or what the cards are drawn with. The app asks
// its page or, that not there, the one with no window.

import { useEffect } from "react";
import { windowless } from "../capacitor";
import type { Plugin } from "../api/types/Plugin";
import type { TaskId } from "../api/types/TaskId";
import { Rejected } from "../domain/apply";
import { toBeDone } from "../domain/card-done";
import { isoDate } from "../domain/dates";
import { occurrence } from "../domain/repeat";
import { tr } from "../i18n";
import type { CardCall } from "../mobile";
import { session } from "../mobile/session";
import { settle } from "../mobile/watch";
import { NextTodo } from "../native";
import { madeByUser } from "../plugins/events";
import { onDevice } from "../plugins/on-device";
import { pausedHere } from "../plugins/safety";
import { LATE, type Said, tell } from "../plugins/told";
import { useSession } from "../session";
import type { Session } from "../signed-in";
import type { Store } from "../sync/store";
import { wentWrong } from "./plugin-switches";

/** How long the copy here, from before the app was last closed maybe, may take to catch up with the server before a task is marked
 * done, and what was changed to reach the server; later, it goes from the app's page. */
const CATCH_UP_MS = 2500;
const SEND_MS = 3000;
/** How much of its time a call has left once all else has had what it may take: to hand over the cards, and what went wrong. */
const LEFT_MS = 1000;

/** What `done` comes to by `at`, in milliseconds since 1970, or `late`. */
const by = <T,>(at: number, done: Promise<T>, late: T) => Promise.race([done, new Promise<T>((r) => setTimeout(r, at - Date.now(), late))]);

/** Once the server has all that was changed here. */
const sent = (store: Store) =>
  new Promise<void>((done) => {
    const look = () => {
      if (store.getView().pending > 0) return;
      stop();
      done();
    };
    const stop = store.subscribe(look);
    look();
  });

/** Marks task `id` done at its time due on `due`, as a card of `plugin`'s asks, with nobody there to ask; why not, should it not be. */
function markDone({ store, user }: Session, plugin: Plugin, id: TaskId, due: string | undefined): string | undefined {
  const view = store.getView();
  const { board } = view;
  const t = toBeDone(view, plugin, id, due);
  if (typeof t === "string") return t;
  // To be done all the same, the app asks first.
  if (board.status(t) === "waiting") return board.waitingOn(t) > 0 ? tr("“{{title}}”的前置尚未完成，仍要完成请打开 App", { title: t.title }) : tr("“{{title}}”未到可做时间，仍要完成请打开 App", { title: t.title });
  try {
    const made = store.commit([{ op: "task.update", id: t.id, done: true, today: isoDate(new Date()), occurrence: occurrence(t) }]);
    madeByUser(store, user.id, made.id, made.effects);
  } catch (e) {
    if (!(e instanceof Rejected)) throw e;
    return e.message;
  }
}

export function CardCalls() {
  const signedIn = useSession();
  useEffect(() => {
    const act = async (call: CardCall) => {
      let error: string | undefined;
      if (call.plugin === undefined) {
        session()?.changed();
      } else if (!pausedHere()) {
        const left = call.until - LEFT_MS;
        if ("done" in call) await by(Math.min(Date.now() + CATCH_UP_MS, left), signedIn.connected(), undefined);
        const { board } = signedIn.store.getView();
        const plugin = board.snapshot.plugins.find((p) => p.id === call.plugin && onDevice(board, p));
        const manifest = plugin?.package!.manifest;
        const tapped = "done" in call || call.event === "card.action";
        const hear = (said: Said) => by(left, tell(signedIn.user.id, call.plugin, said, said.event === "card.action" ? left : undefined), LATE);
        // Tapped too long ago, the page still coming up or frozen meanwhile: the user has been told so by now.
        if (tapped && Date.now() > left) error = LATE;
        else if ("done" in call) {
          error = plugin ? markDone(signedIn, plugin, call.done, call.due) : tr("插件未在这台设备上启用");
          // The card is as it was before, or was behind already.
          if (manifest?.background) await hear({ event: "card.refresh", value: undefined });
        } else if (manifest) {
          const { id: _, until: __, plugin: ___, ...said } = call;
          const wrong = await hear(said);
          if (said.event === "card.action" && wrong !== undefined) error = wentWrong(manifest, wrong);
        }
        // For the app's page to have as it goes on, however that goes from here.
        if (windowless) signedIn.handOver();
      }
      // The widgets have the cards as they are now, not once they settle.
      await by(call.until, Promise.all([settle(), by(Date.now() + SEND_MS, sent(signedIn.store), undefined)]), undefined);
      await NextTodo.cardCalled({ id: call.id, error });
    };
    const heard = NextTodo.addListener("cardCall", (call) => void act(call));
    return () => void heard.then((h) => h.remove());
  }, [signedIn]);
  return null;
}
