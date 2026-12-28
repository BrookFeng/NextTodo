// The banner saying a plugin is recording, for as long as it does, with ending it (docs/design/plugins/runtime.md#录音).

import { useEffect, useState } from "react";
import { tr } from "../i18n";
import { useRecording } from "../plugins/recording";
import { useView } from "../session";
import { installedName } from "./plugin-switches";

export function Recording() {
  const { board } = useView();
  const going = useRecording();
  const by = going && board.snapshot.plugins.find((p) => p.id === going.plugin)?.package;
  if (!by) return null;
  return (
    // Over what is open, to be stopped from anywhere; screen readers find it there by its being a live region, if a silent one.
    <div className="banner remind" data-over aria-live="off">
      <span className="recording" />
      <span>
        <span role="status">{tr("“{{name}}”正在录音", { name: installedName(by.manifest) })}</span> <Elapsed key={going.since} since={going.since} />
      </span>
      <button className="text-btn" onClick={() => going.end(true)}>
        {tr("停止")}
      </button>
    </div>
  );
}

/** How long it is since `since`, as 1:05. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.round((now - since) / 1000);
  return <time>{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</time>;
}
