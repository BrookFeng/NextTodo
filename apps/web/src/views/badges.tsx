// Plugins' badges on a task (docs/ui/plugins.md#小标签): after its own tags, those of the plugins running here.

import type { PluginBadge } from "../api/types/PluginBadge";
import type { TaskId } from "../api/types/TaskId";
import { useRunning } from "../plugins/here";
import { useView } from "../session";

export function useBadges(t: TaskId): PluginBadge[] {
  const { board } = useView();
  const running = useRunning();
  return board.badges(t).filter((b) => running.some((p) => p.id === b.plugin));
}

/** Task `t`'s badges by where its row shows them: right after its title, and with its tags. */
export function useRowBadges(t: TaskId) {
  const badges = useBadges(t);
  return [badges.filter((b) => b.place === "title"), badges.filter((b) => b.place !== "title")] as const;
}

/** A badge on a task's row. */
export const BadgeTag = ({ badge }: { badge: PluginBadge }) => <span className={`m-tag badge-${badge.color}`}>{badge.text}</span>;

/** The badges put after a task's title on its row. */
export function TitleBadges({ badges }: { badges: PluginBadge[] }) {
  if (!badges.length) return null;
  return (
    <span className="title-badges">
      {badges.map((b) => (
        <BadgeTag key={b.plugin} badge={b} />
      ))}
    </span>
  );
}

/** Task `t`'s badges as the details show them, after its tags. */
export function BadgeChips({ task }: { task: TaskId }) {
  return useBadges(task).map((b) => (
    <span key={b.plugin} className={`tag-chip badge-${b.color}`}>
      <span>{b.text}</span>
    </span>
  ));
}
