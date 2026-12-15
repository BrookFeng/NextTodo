// The plugins' panels (docs/ui/plugins.md#面板): in a task's details under its description, at the top of
// “接下来”, and in the desktop app's menu bar panel; one block each, as tall as what it shows, up to half the screen.
// Each can be turned off on this device.

import type { Panel } from "../api/types/Panel";
import type { PanelAt } from "../api/types/PanelAt";
import { app, desktopOs } from "../api/http";
import type { Plugin } from "../api/types/Plugin";
import type { TaskId } from "../api/types/TaskId";
import { tr } from "../i18n";
import { useKept } from "../kept";
import { reach } from "../domain/plugins";
import { usePanelPlugins } from "../plugins/here";
import { useView } from "../session";
import { PluginBlock } from "../plugins/host";
import { Switch } from "../ui/controls";

/** The panels turned off on this device, each `<plugin ID> <panel ID>`, and how to turn one on or off. */
function useHidden(): [string[], (plugin: Plugin, panel: Panel, shown: boolean) => void] {
  const [kept, keep] = useKept("nexttodo.hiddenPanels");
  const hidden: string[] = kept ? JSON.parse(kept) : [];
  return [
    hidden,
    (plugin, panel, shown) => {
      const key = `${plugin.id} ${panel.id}`;
      keep(JSON.stringify(shown ? hidden.filter((k) => k !== key) : [...hidden, key]));
    },
  ];
}

export function PluginPanels({ at, task }: { at: PanelAt; task?: TaskId }) {
  const [hidden] = useHidden();
  const { board, all } = useView();
  // In a task's details, not by a plugin whose scope leaves the task out.
  const folder = task && (board.task(task)?.folder_id ?? null);
  const panels = usePanelPlugins(at)
    .filter((plugin) => folder === undefined || reach(all, plugin)(folder))
    .flatMap((plugin) => (plugin.package!.manifest.panels ?? []).filter((p) => p.at === at).map((panel) => ({ plugin, panel })))
    .filter(({ plugin, panel }) => !hidden.includes(`${plugin.id} ${panel.id}`));
  return panels.map(({ plugin, panel }) => (
    <div key={`${plugin.id} ${panel.id}`} className="plugin-panel">
      <PluginBlock plugin={plugin} at={{ place: "panel", id: panel.id }} on={{ task }} fit />
    </div>
  ));
}

const LABELS: Record<PanelAt, () => string> = {
  detail: () => tr("在事项详情中显示"),
  next: () => tr("在“接下来”顶部显示"),
  tray: () => (desktopOs === "macOS" ? tr("在菜单栏小窗中显示") : tr("在托盘小窗中显示")),
};

/** Plugin `plugin`'s panels that can show on this device: those in the menu bar panel on computers alone. */
export const panelsHere = (plugin: Plugin) => (plugin.package!.manifest.panels ?? []).filter((p) => p.at !== "tray" || app === "desktop");

/** “显示”: a switch for each of plugin `plugin`'s panels, on this device. */
export function PanelSwitches({ plugin }: { plugin: Plugin }) {
  const [hidden, show] = useHidden();
  const panels = panelsHere(plugin);
  if (!panels.length) return null;
  return (
    <>
      <h2 className="group-title">{tr("显示")}</h2>
      <div className="group settings">
        {panels.map((panel) => (
          <Switch
            key={panel.id}
            label={LABELS[panel.at]()}
            on={!hidden.includes(`${plugin.id} ${panel.id}`)}
            onChange={(on) => show(plugin, panel, on)}
          />
        ))}
      </div>
      <p className="group-note">{tr("仅对这台设备生效")}</p>
    </>
  );
}
