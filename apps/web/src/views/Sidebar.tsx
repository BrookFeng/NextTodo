// The sidebar (docs/ui.md#布局): the pages as this device arranges them, the tree of folders and, at the foot, the user. On
// a computer beside the page; on a phone it slides in over it (docs/ui/pages.md#手机上的左栏).

import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Lock, RefreshCw } from "lucide-react";
import { Fragment, type ReactNode, type RefObject, useMemo, useRef } from "react";
import { useLocation } from "wouter";
import type { FolderId } from "../api/types/FolderId";
import { tr } from "../i18n";
import * as local from "../local";
import { lockNow, usePrivacyLock } from "../lock";
import { pageCounts, pagedFilters, readyIn, useFilter } from "../next-filter";
import { useBuiltIn, usePrefs, useSession, useView } from "../session";
import { Tip } from "../ui/feedback";
import { Fold } from "../ui/fold";
import { useWide } from "../ui/hooks";
import { Done, Icon } from "../ui/icons";
import { setClosedFolders, setFolderClosed, useClosedFolders } from "./closed-folders";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { useTreeDrag } from "./drag";
import { useSyncNow } from "./DriveSync";
import { FolderGlyph } from "./folder-look";
import { FolderContextMenu, usePlaceFolder } from "./FolderMenu";
import { addedAt, attachmentsAt, folderPageAt, folderUrl, settingsUrl } from "./nav";
import { MORE, keyAt } from "./page-order";
import { type Page, PageIcon, isPlugins, pageKey, pageTitle, pageUrl, usePages } from "./pages";
import { FolderName, sharer } from "./share";
import { useUnsent } from "./status";

/** `search` is what searches, a field or what goes to it, `searching` while its results have the page, none of the items
 * here then the one shown; `go` takes the page to an item's address. */
export function Sidebar({ search, searching = false, go }: { search: ReactNode; searching?: boolean; go(to: string): void }) {
  const { board } = useView();
  const wide = useWide();
  const [location] = useLocation();
  const builtIn = { next: useBuiltIn("next"), calendar: useBuiltIn("calendar") };
  const at = searching || addedAt(location) !== undefined ? null : location === "/done" ? "done" : keyAt(location, builtIn);
  const { bar, more, shown } = usePages();
  const showing = new Set([...shown.bar, ...shown.more].map(pageKey));
  const { filters } = usePrefs();
  const counts = useMemo(() => pageCounts(board, pagedFilters(filters)), [board, filters]);
  const listed = useFilter(board, "next");
  const moreOpen = !useClosedGroups(board.me).has("sidebar-more");
  const item = (to: string, on: boolean, icon: ReactNode, title: string, count?: number) => (
    <button key={to} className={`sb-item${on ? " on" : ""}`} onClick={() => go(to)}>
      <span className="tw" />
      {icon}
      <span className="truncate">{title}</span>
      {count !== undefined && <span className="count">{count}</span>}
    </button>
  );
  // “接下来” has 已完成 along, in its place with it off here; 文件夹 is the tree, 设置 at the foot.
  const lists = (p: Page) => p === "next" || (p !== "folders" && p !== "settings" && showing.has(pageKey(p)));
  const count = (p: Page) => (p === "next" ? readyIn(board, listed).length : typeof p === "string" || isPlugins(p) ? undefined : counts.get(p.page));
  const items = (p: Page) =>
    lists(p) && (
      <Fragment key={pageKey(p)}>
        {showing.has(pageKey(p)) && item(pageUrl(p), at === pageKey(p), <PageIcon p={p} size={18} />, pageTitle(p), count(p))}
        {p === "next" && item("/done", at === "done", <Icon of={Done} size={18} />, tr("已完成"))}
      </Fragment>
    );
  const scroll = useRef<HTMLDivElement>(null);
  // On a phone all the pages, the tab bar's first, and the tree last wherever 文件夹 is among them: long, it would have
  // those after it out of sight.
  const parts = wide ? bar : [...[...bar, ...more].filter((e) => e !== "folders"), "folders" as const];
  return (
    <div className="sb-inner">
      <div className="sb-head" data-tauri-drag-region="deep">
        <span className="brand">
          <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
          NextTodo
        </span>
      </div>
      {search}
      <div className="sb-scroll" ref={scroll}>
        {parts.map((e) =>
          e === "folders" ? (
            <Tree key={e} scroll={scroll} at={at === "folders" ? (attachmentsAt(location) ?? folderPageAt(location)) : undefined} go={go} />
          ) : e !== MORE ? (
            items(e)
          ) : (
            more.some(lists) && (
              <div key={MORE} className="sb-part">
                <div className="sb-label">
                  <button className="fold-title" aria-expanded={moreOpen} onClick={() => setGroupClosed(board.me, "sidebar-more", moreOpen)}>
                    {tr("更多")}
                    <span className="chev">
                      <Icon of={ChevronDown} size={16} />
                    </span>
                  </button>
                </div>
                <Fold open={moreOpen}>{more.map(items)}</Fold>
              </div>
            )
          ),
        )}
      </div>
      <div className="sb-foot">
        {local.inLocalMode() ? <LocalFoot on={at === "settings"} go={go} /> : <Foot on={at === "settings"} go={go} sub={null} />}
      </div>
    </div>
  );
}

/** The tree of folders in what scrolls, `scroll`: the root first, with the folders inside it; then each folder others share
 * with the user, which stays where it is, with who shares it. `at` is the folder whose page is shown, `null` for the root. */
function Tree({ scroll, at, go }: { scroll: RefObject<HTMLDivElement | null>; at: FolderId | null | undefined; go(to: string): void }) {
  const { board } = useView();
  const collapsed = useClosedFolders(board.me);
  // Folded all the way, whether or not the root is: folding them all leaves it open, showing the first level.
  const nested = board.folderTree().filter((f) => f !== null && board.subfolders(f).length > 0);
  const folded = nested.every((f) => collapsed.has(f));
  const place = usePlaceFolder();
  useTreeDrag(scroll, {
    canPlace: (folder, parent) => board.canMove(folder, parent),
    place,
    unfold: (id) => setFolderClosed(board.me, id, false),
  });
  const tree = (id: FolderId | null, parent: FolderId | null, depth: number): ReactNode => {
    const kids = board.subfolders(id);
    const open = !collapsed.has(id);
    const count = board.within(id).filter((t) => t.done_at === null).length;
    const theirs = id && sharer(board, id);
    return (
      <div key={id ?? "root"}>
        <FolderContextMenu folder={id}>
          <button
            className={`sb-item${at === id ? " on" : ""}`}
            style={{ paddingLeft: 10 + depth * 12 }}
            data-into={id ?? ""}
            data-parent={parent ?? ""}
            data-depth={depth}
            data-fixed={theirs || !board.editable(id) ? "" : undefined}
            data-closed={kids.length && !open ? "" : undefined}
            onClick={() => go(folderUrl(id))}
          >
            <span
              className={`tw${kids.length && open ? " open" : ""}`}
              onClick={(e) => {
                if (!kids.length) return;
                e.stopPropagation();
                setFolderClosed(board.me, id, open);
              }}
            >
              {kids.length > 0 && <Icon of={ChevronRight} size={14} width={2.2} />}
            </span>
            <FolderGlyph board={board} id={id} />
            <span className="truncate">
              <FolderName board={board} id={id} />
            </span>
            <span className="count">{count || ""}</span>
          </button>
        </FolderContextMenu>
        {kids.length > 0 && <Fold open={open}>{kids.map((f) => tree(f.id, id, depth + 1))}</Fold>}
      </div>
    );
  };
  return (
    <div className="sb-part">
      <div className="sb-label">
        {tr("文件夹")}
        {nested.length > 0 && (
          <Tip label={folded ? tr("全部展开") : tr("全部收起")}>
            <button className="icon-btn sb-fold" onClick={() => setClosedFolders(board.me, folded ? [] : nested)}>
              <Icon of={folded ? ChevronsUpDown : ChevronsDownUp} size={16} />
            </button>
          </Tip>
        )}
      </div>
      {tree(null, null, 0)}
      {board.sharedWithMe().length > 0 && (
        <div data-theirs>
          <div className="sb-label">{tr("共享给我")}</div>
          {board.sharedWithMe().map((f) => tree(f.id, null, 0))}
        </div>
      )}
    </div>
  );
}

/** The sidebar's bottom row: the user, who opens the settings, and the lock. */
function Foot({ on, go, sub, children }: { on: boolean; go(to: string): void; sub: { text: string; warn: boolean } | null; children?: ReactNode }) {
  const { user } = useSession();
  const { text, warn } = useUnsent() ?? sub ?? { text: tr("账号和设置"), warn: false };
  const lock = usePrivacyLock();
  return (
    <>
      <button className={`sb-user${on ? " on" : ""}`} onClick={() => go(settingsUrl())}>
        <span className="avatar">{[...user.display_name][0]}</span>
        <span className="folder-main">
          <span>{user.display_name}</span>
          <span className={`folder-sub full${warn ? " warn" : ""}`}>{text}</span>
        </span>
      </button>
      {children}
      {lock && (
        <Tip label={tr("锁定")}>
          <button className="icon-btn" onClick={lockNow}>
            <Icon of={Lock} size={18} />
          </button>
        </Tip>
      )}
    </>
  );
}

/** In local mode, how syncing through a drive goes, under the name, and syncing now (docs/ui.md#同步状态);
 * apart, as it is looked at every few seconds. */
function LocalFoot({ on, go }: { on: boolean; go(to: string): void }) {
  const shown = useSyncNow();
  return (
    <Foot on={on} go={go} sub={shown}>
      {shown && !shown.stopped && (
        <Tip label={tr("立即同步")}>
          <button className={`icon-btn${shown.busy ? " spin" : ""}`} onClick={() => void shown.sync()}>
            <Icon of={RefreshCw} size={18} />
          </button>
        </Tip>
      )}
    </Foot>
  );
}
