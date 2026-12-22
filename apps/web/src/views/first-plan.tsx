// What “接下来” says to someone with no tasks at all (docs/ui/next.md#暂无事项时), and the example plan it
// offers: one that shows what the order does once a task is ticked.

import { v7 as uuidv7 } from "uuid";
import type { Op } from "../api/types/Op";
import type { Board } from "../domain/board";
import { lastKey, lastKeys } from "../domain/keys";
import { tr } from "../i18n";
import { useCommit, useUndo, useView } from "../session";
import { useFeedback } from "../ui/feedback";
import { EmptyArt } from "../ui/theme-art";

/** The example's tasks, each with which of those before it have to be done first. */
const plan = (): [title: string, after: number[]][] => [
  [tr("确定时间和人数"), []],
  [tr("预订营地"), [0]],
  [tr("列出物品清单"), [0]],
  [tr("采购食材和装备"), [2]],
  [tr("收拾行李"), [3]],
  [tr("出发"), [1, 4]],
];

function planOps(board: Board): Op[] {
  const folder_id = uuidv7();
  const name = tr("周末露营（示例）");
  const tasks = plan().map(([title, after]) => ({ id: uuidv7(), title, after }));
  const keys = lastKeys([], tasks.length);
  const description = tr(
    "点按标题左侧的圆圈完成此项，“预订营地”和“列出物品清单”随即出现在“接下来”。\n\n打开所在文件夹并切换到关系图，可查看整个计划。不再需要时，删除该文件夹即可。",
  );
  return [
    { op: "folder.create", id: folder_id, name, sort_key: lastKey(board.subfolders(null).map((f) => f.sort_key)) },
    ...tasks.map(({ id, title }, i): Op => ({ op: "task.create", id, title, folder_id, sort_key: keys[i], ...(i === 0 && { description }) })),
    ...tasks.flatMap(({ id, after }) => after.map((i): Op => ({ op: "dep.add", before: tasks[i].id, after: id }))),
  ];
}

export function FirstPlan() {
  const { board } = useView();
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  const add = () => {
    const made = commit(planOps(board));
    if (made) snack({ text: tr("已放入示例计划"), action: tr("撤销"), onAction: () => undo(made.id) });
  };
  return (
    <div className="empty first-plan">
      <EmptyArt />
      <h2>{tr("此处显示当前可做的事项")}</h2>
      <p>{tr("为事项设置前置后，须等待的暂不列出，前置完成后自动出现。可直接添加事项，或放入示例计划体验。")}</p>
      <button className="filled-btn" onClick={add}>
        {tr("放入示例计划")}
      </button>
    </div>
  );
}
