// The plugins' backgrounds (docs/design/plugins.md#扩展点): a frame each, not shown, running while NextTodo
// is open and unlocked; in one page or window of the user's on this device at a time, the others taking
// over as it closes. What goes wrong in them is kept for their pages, not said. They start again as the copy comes
// anew whole, the changes in it not told of one by one: as they start, they catch up from the data.

import { useEffect, useState } from "react";
import { windowless } from "../capacitor";
import { logError } from "../plugins/errors";
import { useRunning } from "../plugins/here";
import { PluginFrame } from "../plugins/shown";
import { useTold } from "../plugins/told";
import { useSession, useView } from "../session";
import { webLocks } from "../sync/locks";

export function PluginBackgrounds() {
  const told = useTold();
  // With no window, those it has something for alone: it is there for a moment.
  const plugins = useRunning().filter((p) => p.package!.manifest.background && (!windowless || told.has(p.id)));
  const { fresh } = useView();
  const ours = useTurn(plugins.length > 0);
  if (!ours) return null;
  return (
    <div hidden>
      {plugins.map((plugin) => (
        <PluginFrame key={`${plugin.id} ${plugin.package!.file} ${plugin.package!.generation} ${fresh}`} plugin={plugin} at={{ place: "background" }} onError={(message) => logError(plugin.id, message)} />
      ))}
    </div>
  );
}

/** Whether the backgrounds run in this page: once `wanted`, waiting while another page has them. The page with no window has
 * them at once: the app's own is stopped then (docs/android.md#停住的页面), and has them again as it goes on, once its copy has
 * what they did there: as they start, they put up their cards by it. */
function useTurn(wanted: boolean): boolean {
  const session = useSession();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!wanted || !webLocks) return;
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
  }, [wanted, session]);
  // A page on plain HTTP has no Web Locks to take turns by: each runs them (docs/web.md#经-http-打开).
  return webLocks ? held : wanted;
}
