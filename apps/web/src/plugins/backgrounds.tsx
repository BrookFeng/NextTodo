// The plugins' backgrounds (docs/design/plugins.md#扩展点): a frame each, not shown, running while NextTodo
// is open and unlocked; in one page or window of the user's on this device at a time, the others taking
// over as it closes. What goes wrong in them is kept for their pages, not said. They start again as the copy comes
// anew whole, the changes in it not told of one by one: as they start, they catch up from the data.

import { useEffect, useState } from "react";
import type { Plugin } from "../api/types/Plugin";
import { windowless } from "../capacitor";
import { useSession, useView } from "../session";
import { webLocks } from "../sync/locks";
import { logError } from "./errors";
import { PluginFrame } from "./host";

/** Those of `plugins`, fetched with the frames: a page that can't fetch these takes no turn. */
export function Backgrounds({ plugins }: { plugins: Plugin[] }) {
  const { fresh } = useView();
  if (!useTurn()) return null;
  return (
    <div hidden>
      {plugins.map((plugin) => (
        <PluginFrame key={`${plugin.id} ${plugin.package!.file} ${plugin.package!.generation} ${fresh}`} plugin={plugin} at={{ place: "background" }} onError={(message) => logError(plugin.id, message)} />
      ))}
    </div>
  );
}

/** Whether the backgrounds run in this page: waiting while another page has them. The page with no window has
 * them at once: the app's own is stopped then (docs/android.md#停住的页面), and has them again as it goes on, once its copy has
 * what they did there: as they start, they put up their cards by it. */
function useTurn(): boolean {
  const session = useSession();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!webLocks) return;
    const locks = webLocks;
    const stop = new AbortController();
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    const turns = async () => {
      for (let again = false; !stop.signal.aborted; again = true) {
        let ours = true;
        try {
          await locks.request(`nexttodo.pluginBackgrounds ${session.user.id}`, windowless ? { steal: true } : { signal: stop.signal }, async () => {
            if (again) await session.catchUp();
            if (ours && !stop.signal.aborted) setHeld(true);
            return released;
          });
        } catch (e) {
          if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
          ours = false;
          setHeld(false);
        }
      }
    };
    void turns();
    return () => {
      stop.abort();
      release();
      setHeld(false);
    };
  }, [session]);
  // A page on plain HTTP has no Web Locks to take turns by: each runs them (docs/web.md#经-http-打开).
  return webLocks ? held : true;
}
