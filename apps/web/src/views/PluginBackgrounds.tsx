// The plugins' backgrounds (plugins/backgrounds.tsx), fetched once a plugin that runs has one. Not fetched, that is kept for their
// pages, as what goes wrong in them is.

import { windowless } from "../capacitor";
import { logError } from "../plugins/errors";
import { useRunning } from "../plugins/here";
import { useTold } from "../plugins/told";
import { tr } from "../i18n";
import { later } from "../ui/later";

const Backgrounds = later(() => import("../plugins/backgrounds").then((m) => m.Backgrounds), {
  ahead: false,
  onMissing: ({ plugins }) => plugins.forEach((p) => logError(p.id, tr("此处内容未能加载，请联网后重新加载。"))),
});

export function PluginBackgrounds() {
  const told = useTold();
  // With no window, those it has something for alone: it is there for a moment.
  const plugins = useRunning().filter((p) => p.package!.manifest.background && (!windowless || told.has(p.id)));
  return plugins.length > 0 && <Backgrounds plugins={plugins} />;
}
