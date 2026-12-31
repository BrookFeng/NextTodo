// Which task a button of a plugin's card marks done, for what draws the cards here and for Android's widgets
// (docs/design/plugins/runtime.md#卡片).

import type { Plugin } from "../api/types/Plugin";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { tr } from "../i18n";
import type { Board } from "./board";
import type { Base } from "./data";
import { reach } from "./plugins";

/** The task a button of a card of `plugin`'s marks done, `id` at its time due on `due`; or why it isn't to be: the plugin, whose scope
 * may be another by now, couldn't do so by itself, or the card is behind, on this device or another. */
export function toBeDone({ board, all }: { board: Board; all: Base }, plugin: Plugin, id: TaskId, due: string | undefined): Task | string {
  const t = board.task(id);
  if (!t) return tr("该事项已删除");
  if (!plugin.package!.manifest.permissions?.includes("write")) return tr("插件无修改事项的权限");
  if (!reach(all, board.me, plugin)(t.folder_id)) return tr("插件只能修改选定的文件夹中的事项");
  const { title } = t;
  if (t.done_at !== null) return t.dropped ? tr("“{{title}}”已放弃", { title }) : tr("“{{title}}”已完成", { title });
  if (t.paused) return tr("“{{title}}”已暂停，请先恢复", { title });
  // Without it, each tap on a card not drawn anew yet would do one time more.
  if (t.due?.repeat && due === undefined) return tr("卡片没有写明完成“{{title}}”的哪一次，请打开事项完成", { title });
  if (t.due?.repeat && t.due.date !== due) return tr("“{{title}}”的这一次已完成或已改期", { title });
  return t;
}
