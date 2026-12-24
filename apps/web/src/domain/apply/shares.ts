// Who a folder is shared with, which only undoing changes here: the rest of it needs the server.

import type { FolderId } from "../../api/types/FolderId";
import type { Role } from "../../api/types/Role";
import type { Share } from "../../api/types/Share";
import { tr } from "../../i18n";
import { showsIn } from "../plugins";
import { type Cx, push, Rejected } from "./cx";
import { cutOff } from "./folders";
import { areaAt, spaceOf, subtreeOf, subtreeTasks } from "./places";

/** Shares the user's folder `root` with `user` too, if it can be, checked as `Cx::add_member` does.
 * The first time, its tasks lose their dependencies on those outside it. */
export function addMember(cx: Cx, root: FolderId, user: string) {
  const space = spaceOf(cx, root);
  const area = areaAt(cx, root);
  if (area && !showsIn(area, "tree")) throw new Rejected("invalid", tr("插件隐藏或不在文件夹树里显示的文件夹不能共享"));
  if (space.root !== null && space.root !== root) throw new Rejected("invalid", tr("共享的文件夹中的文件夹不能再共享"));
  const share = cx.d.shares.get(root);
  if (!share) {
    const { name } = cx.d.folders.get(root)!;
    if (subtreeOf(cx, root).some((f) => cx.d.shares.has(f.id))) throw new Rejected("invalid", tr("“{{name}}”中已有共享的文件夹，不能再共享", { name }));
    const named = (s: Share) => s.owner === cx.me && cx.d.folders.get(s.folder_id)!.name === name;
    if ([...cx.d.shares.values()].some(named)) throw new Rejected("conflict", tr("已共享过名为“{{name}}”的文件夹，请先改名", { name }));
    cutOff(cx, root);
  }
  const members = [...(share?.members ?? []), user].sort();
  push(cx, { kind: "share", before: share ?? null, after: { folder_id: root, owner: cx.me, members, viewers: share?.viewers ?? [] } });
}

/** Takes `user` of the user's shared folder `root` off the tasks they were to do, everyone off them
 * when `everyone`. */
function unassignIn(cx: Cx, root: FolderId, user: string, everyone: boolean) {
  for (const t of subtreeTasks(cx, root)) {
    const assignees = t.assignees.filter((u) => !everyone && u !== user);
    if (assignees.length !== t.assignees.length) push(cx, { kind: "task", before: t, after: { ...t, assignees } });
  }
}

/** Lets `user` change what is in the user's shared folder `root`, or only view it, then off the
 * tasks they were to do. */
export function setRole(cx: Cx, root: FolderId, user: string, role: Role) {
  const share = cx.d.shares.get(root)!;
  const others = share.viewers.filter((v) => v !== user);
  const viewers = role === "view" ? [...others, user].sort() : others;
  if (role === "view") unassignIn(cx, root, user, false);
  if (viewers.length !== share.viewers.length) push(cx, { kind: "share", before: share, after: { ...share, viewers } });
}

/** Takes `user` off the user's shared folder `root`, and off the tasks they were to do. Once nobody
 * is left, it is no longer shared, and nobody is assigned anything. */
export function removeMember(cx: Cx, root: FolderId, user: string) {
  const share = cx.d.shares.get(root)!;
  const last = share.members.length === 1;
  unassignIn(cx, root, user, last);
  const [members, viewers] = [share.members, share.viewers].map((list) => list.filter((m) => m !== user));
  push(cx, { kind: "share", before: share, after: last ? null : { ...share, members, viewers } });
}
