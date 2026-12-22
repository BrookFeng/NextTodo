// Renaming and deleting tags.

import type { Tag } from "../../api/types/Tag";
import { same } from "../data";
import { renamedStyles } from "../tags";
import { listed } from "./check";
import { type Cx, push } from "./cx";
import { barredIn, sharedRoot } from "./places";
import { updateTask } from "./tasks";

/** As in mutate/tags.rs: tag `to` in place of `tag` on the tasks the user may change, or with none
 * taken off; their style follows, and their kept filters when it is renamed. */
export function retagAll(cx: Cx, tag: Tag, to: Tag | null) {
  if (to === tag) return;
  for (const t of [...cx.d.tasks.values()]) {
    const root = sharedRoot(cx, t.folder_id);
    if (!t.tags?.includes(tag) || (root && cx.d.shares.get(root)!.viewers.includes(cx.me)) || barredIn(cx, t.folder_id)) continue;
    updateTask(cx, t, { ...t, tags: listed(renamed(t.tags, tag, to)) });
  }
  const was = cx.d.prefs;
  if (!was) return;
  const prefs = {
    ...was,
    tag_styles: was.tag_styles && renamedStyles(was.tag_styles, tag, to),
    filters:
      was.filters && to !== null
        ? was.filters.map((f) => ({ ...f, tags: f.tags && renamed(f.tags, tag, to), except_tags: f.except_tags && renamed(f.except_tags, tag, to) }))
        : was.filters,
  };
  if (!same(was, prefs)) push(cx, { kind: "prefs", before: was, after: prefs });
}

/** `tags` with `to` in place of `tag`, or without it, each once. */
function renamed(tags: Tag[], tag: Tag, to: Tag | null): Tag[] {
  return [...new Set(tags.flatMap((t) => (t !== tag ? [t] : to !== null ? [to] : [])))];
}
