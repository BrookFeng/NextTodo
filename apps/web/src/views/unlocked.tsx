// The tasks something done unlocked, in a dialog, opened from its snackbar (docs/ui/dialogs.md).

import { useView } from "../session";
import { Modal } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { tr } from "../i18n";
import { useTaskActions } from "./actions";
import { useMarking, useMarks } from "./marks";
import { TaskRow } from "./rows";

export function Unlocked() {
  const { board } = useView();
  const { listed } = useMarks();
  const { unlist } = useMarking();
  const actions = useTaskActions();
  const now = useNow();
  if (!listed) return null;
  return (
    <Modal title={tr("解锁的事项")} onClose={unlist}>
      <div className="group tasks">
        {listed.flatMap((id) => board.task(id) ?? []).map((t) => (
          <TaskRow key={t.id} task={t} board={board} now={now} path selected={false} actions={{ ...actions, open: (t) => (unlist(), actions.open(t)), reveal: (t) => (unlist(), actions.reveal(t)) }} />
        ))}
      </div>
    </Modal>
  );
}
