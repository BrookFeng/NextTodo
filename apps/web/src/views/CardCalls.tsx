// What plugins' cards in Android's widgets want of the page (docs/android/widgets.md#卡片上的按钮): their plugins' backgrounds
// to do as a button tapped says or to bring the cards up to date, or what the cards are drawn with. The app asks its page or,
// that not there, the one with no window.

import { useEffect } from "react";
import { windowless } from "../capacitor";
import type { CardCall } from "../mobile";
import { session } from "../mobile/session";
import { settle } from "../mobile/watch";
import { NextTodo } from "../native";
import { pausedHere } from "../plugins/safety";
import { tell } from "../plugins/told";
import { useSession } from "../session";
import type { Store } from "../sync/store";

/** How long the plugin has for one: the widget waits no longer, nor may the system let the app run on. */
const CALL_MS = 8000;
/** How long what it changed may take to reach the server on top; later, it goes from the app's page. */
const SEND_MS = 3000;

const within = (ms: number, done: Promise<void>) => Promise.race([done, new Promise<void>((r) => setTimeout(r, ms))]);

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

export function CardCalls() {
  const signedIn = useSession();
  useEffect(() => {
    const act = async (call: CardCall) => {
      if (call.plugin === undefined) {
        session()?.changed();
      } else if (!pausedHere()) {
        const { id: _, plugin, ...said } = call;
        await within(CALL_MS, tell(signedIn.user.id, plugin, said));
        // For the app's page to have as it goes on, however that goes from here.
        if (windowless) signedIn.handOver();
      }
      // The widgets have the cards as they are now, not once they settle.
      await Promise.all([settle(), within(SEND_MS, sent(signedIn.store))]);
      await NextTodo.cardCalled({ id: call.id });
    };
    const heard = NextTodo.addListener("cardCall", (call) => void act(call));
    return () => void heard.then((h) => h.remove());
  }, [signedIn]);
  return null;
}
