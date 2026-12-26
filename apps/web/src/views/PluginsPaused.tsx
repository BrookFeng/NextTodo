// The banner saying loading plugins is paused on this device (docs/ui/plugins.md#暂停加载): by the address, by the user, to go
// on, or after some did not run as they should, with turning those off here and going on; and the settings' switch for it.

import { pause, usePaused } from "../plugins/safety";
import { enabling, turned } from "../domain/plugins";
import { thisDevice, thisKind } from "../devices";
import { tr } from "../i18n";
import { useSession, useView } from "../session";
import { Switch } from "../ui/controls";
import { installedName, useEnable } from "./plugin-switches";

export function PluginsPaused() {
  const paused = usePaused();
  const { board } = useView();
  const session = useSession();
  const enable = useEnable();
  if (!paused || paused.by === "checking") return null;
  if (paused.by === "url") {
    return (
      <div className="banner remind">
        <span>{tr("已按网址暂停加载插件")}</span>
      </div>
    );
  }
  const goOn = (
    <button className="text-btn" onClick={() => session.resumePlugins([], [])}>
      {tr("恢复", { context: "pause" })}
    </button>
  );
  if (paused.by === "user") {
    return (
      <div className="banner remind">
        <span>{tr("已暂停加载社区插件")}</span>
        {goOn}
      </div>
    );
  }
  const names = paused.plugins.map((id) => {
    const k = board.snapshot.plugins.find((p) => p.id === id)?.package;
    return k ? installedName(k.manifest) : id;
  });
  const off = () => {
    const done = paused.plugins.map((id) => enable(id, turned(enabling(board.snapshot.plugins, id), thisDevice(board.me), thisKind, board.snapshot.devices ?? [], false)));
    if (!done.every(Boolean)) return;
    // Taken now: the server may confirm some before all are saved, which takes them out of what waits for it.
    const changes = session.store.queued;
    // Not saved, they would load again at the next start.
    void session.store.saved().then((saved) => saved && session.resumePlugins(changes, paused.plugins));
  };
  return (
    <div className="banner remind">
      <span>
        {tr("上次插件未能正常运行，已暂停加载插件")}
        <br />
        <small>{names.join(tr("、"))}</small>
      </span>
      <button className="text-btn" onClick={off}>
        {names.length > 1 ? tr("全部停用") : tr("停用", { context: "plugin" })}
      </button>
      {goOn}
    </div>
  );
}

export function PauseSwitch() {
  const paused = usePaused();
  const session = useSession();
  return (
    <Switch
      label={tr("暂停加载社区插件")}
      sub={tr("仅对这台设备生效，用于排查问题")}
      on={paused !== null && paused.by !== "checking"}
      disabled={paused?.by === "url"}
      onChange={(on) => (on ? pause() : session.resumePlugins([], []))}
    />
  );
}
