// The desktop layout: folders on the left, which can be folded away, the list in the middle, and the
// open task's details on the right.

import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Lock, PanelLeft, RefreshCw } from "lucide-react";
import { Fragment, type MouseEvent, type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { Link, Redirect, useLocation, useSearchParams } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import type { FolderId } from "../api/types/FolderId";
import { formatToday } from "../domain/dates";
import { lockNow, usePrivacyLock } from "../lock";
import { useBlankCloses } from "../prefs";
import { useBuiltIn, useConnection, useSession, useView } from "../session";
import { back, useBack } from "../ui/back";
import { Tip } from "../ui/feedback";
import { Fold } from "../ui/fold";
import { useNow, useThreeColumns } from "../ui/hooks";
import { AddedBody } from "./added";
import { Back, Done, Icon, Search } from "../ui/icons";
import { inSelection } from "../ui/menu";
import { BatchButton, BatchTools, batchTitle, useBatch } from "./batch";
import { useColumns } from "./columns";
import { Crumbs } from "./crumbs";
import { Detail } from "./Detail";
import { useTreeDrag } from "./drag";
import { FolderContextMenu, FolderMenu, usePlaceFolder } from "./FolderMenu";
import { CalendarBody, CalendarViewSeg, useCalendarPick, useCalendarView, useMonthTitles } from "./calendar";
import { setClosedFolders, setFolderClosed, useClosedFolders } from "./closed-folders";
import { DoneViewSeg, RecapBody, useDoneView } from "./recap";
import { ByFolderButton, DoneBody, FolderBody, FolderGraph, FolderViewSeg, NextBatchButton, NextBody, SearchResults, useShownView } from "./lists";
import { FilterButton } from "./filter";
import { QuickAdd } from "./quick-add";
import { LevelCrumbs, PluginPageBody, PluginSettingsButton, PluginViewBody, usePluginPageAt } from "./PluginPages";
import { MORE } from "./page-order";
import { NextGone, type Page, PageIcon, pageKey, pageTitle, pageUrl, useKeepLast, usePages } from "./pages";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { type Levels, levelNames } from "../plugins/host";
import { said } from "./plugin-switches";
import { readyIn, useFilter } from "../next-filter";
import { addedAt, attachmentsAt, folderUrl, settingsUrl, useRevealRequest, useSelection } from "./nav";
import { type SettingsAt, SettingsPage, settingsHead, useSettingsAt } from "./Settings";
import { FolderGlyph, styled } from "./folder-look";
import { FolderName, SharedWith, sharer } from "./share";
import { useSyncNow } from "./DriveSync";
import { FolderDescription } from "./folder-description";
import { type AttachmentKind, AttachmentsBody, KindSeg } from "./folder-attachments";
import * as local from "../local";
import { tr } from "../i18n";

/** What a click in the middle column is meant for; anywhere else there it closes the details. The
 * time grid's blank half hours and the month's days written with titles are picked, the column edges
 * dragged. */
const MEANT = "button, a, input, textarea, select, label, form, [role], [tabindex], .row, .tg, .cal-titles, .col-edge, svg";

export function Desktop({ onSignOut }: { onSignOut(): void }) {
  const [location, navigate] = useLocation();
  const { board } = useView();
  const [sideOpen, setSideOpen] = useState(true);
  const { selected, close } = useSelection();
  // As on phones, a task not here (yet) shows nothing: one opened from outside may still be on its way.
  const open = selected !== null && board.task(selected) !== undefined;
  const three = useThreeColumns();
  const pane = useRef<HTMLElement>(null);
  const columns = useColumns({ sidebar: sideOpen, pane: open }, !three);
  useBack("panel", open ? close : null);
  const [blankCloses] = useBlankCloses();
  /** Over the middle column, the details have it covered until closed, as the phone's sheet. */
  const covering = open && !three;
  // In the column itself: not on what a dialog opened from it puts over the page.
  const blank = (e: MouseEvent<HTMLElement>) => open && blankCloses && e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest(MEANT);
  // Esc closes what is open over the page, the latest first, as back does on Android: the details, the
  // graph's linking, which then leaves Esc alone. Not what a field, a dialog or a menu takes.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest("input, textarea") && back("panel")) e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  // The pane keeps showing the task it was closed on while it slides away, and lets go of it after.
  const [shown, setShown] = useState(open ? selected : null);
  if (open && selected !== shown) setShown(selected);
  const now = useNow();
  const batch = useBatch();
  const [query, setQuery] = useState("");
  // Searching leaves the page the tasks were being chosen on.
  const search = (q: string) => {
    setQuery(q);
    batch.end();
  };
  // Quick add (`/?add`) is on the page of what to do next and the calendar on a day (`/calendar?view=`)
  // on theirs, which a search covers; as is the page of tasks just added, opened.
  const [params] = useSearchParams();
  if ((params.has("add") || (location === "/calendar" && params.has("view"))) && query) setQuery("");
  const added = addedAt(location);
  const [was, setWas] = useState(location);
  if (location !== was) {
    setWas(location);
    if (added !== undefined) setQuery("");
  }
  // And what the app opens here from elsewhere, the panel or a reminder, each time.
  const opened = useHistoryState<{ opened?: number } | null>()?.opened;
  const [seen, setSeen] = useState(opened);
  if (opened !== seen) {
    setSeen(opened);
    if (opened) setQuery("");
  }
  // Gone back to, it isn't opened again.
  useEffect(() => {
    if (opened && history.state?.opened === opened) history.replaceState({ ...history.state, opened: undefined }, "");
  }, [opened]);
  // A search the address asks for (`searchUrl`), a plugin's `nt.ui.go`: its words in the sidebar's field, focused. After
  // `opened`, which such a link has too and which would clear them.
  const field = useRef<HTMLInputElement>(null);
  const searched = params.get("search");
  const [took, setTook] = useState<string | null>(null);
  if (searched !== took) {
    setTook(searched);
    if (searched !== null) setQuery(searched);
  }
  const tookSearch = useEffectEvent(() => {
    batch.end();
    field.current?.focus();
    navigate(location, { replace: true });
  });
  useEffect(() => {
    if (searched !== null) tookSearch();
  }, [searched]);
  // And a task to show, on its folder's: each time it is asked, a search made while it waits staying.
  const request = useRevealRequest();
  const [asked, setAsked] = useState(request);
  if (request !== asked) {
    setAsked(request);
    if (request) setQuery("");
  }
  const folder = location.match(/^\/folders\/([^/]+)$/)?.[1] ?? null;
  const listing = attachmentsAt(location);
  const attaching = useBuiltIn("attachments");
  const view = useShownView(folder);
  const settings = useSettingsAt(location);
  const calendar = useBuiltIn("calendar");
  const next = useBuiltIn("next");
  const { home } = usePages(location);
  useKeepLast(location);
  const [doneView] = useDoneView();
  const pluginPage = usePluginPageAt(location);
  const [levels, setLevels] = useState<Levels | null>(null);
  const at =
    location === "/done"
      ? "done"
      : added !== undefined
        ? "added"
      : location === "/calendar" && calendar
        ? "calendar"
        : pluginPage !== undefined
          ? "plugin"
          : listing !== undefined
          ? (listing ?? "root")
          : location.startsWith("/folders")
          ? (folder ?? "root")
          : location.startsWith("/settings")
            ? "settings"
            : "next";

  let main: ReactNode;
  if (query.trim()) {
    main = (
      <Page title={tr("搜索")}>
        <SearchResults query={query} now={now} />
      </Page>
    );
  } else if (listing !== undefined) {
    // Gone meanwhile, out of the folder tree, or the plugin turned off here.
    main =
      listing && !board.inTree(listing) ? (
        <Redirect to="/folders" replace />
      ) : !attaching ? (
        <Redirect to={folderUrl(listing)} replace />
      ) : (
        <AttachmentsPage folder={listing} />
      );
  } else if (at === "next" && !next) {
    main = <NextGone />;
  } else if (at === "next") {
    main = (
      <Page
        title={batch.on ? batchTitle(batch.tasks.length) : tr("接下来")}
        crumbs={formatToday(now)}
        actions={
          batch.on ? (
            <BatchTools />
          ) : (
            <div className="head-actions">
              <FilterButton page="next" />
              <ByFolderButton />
              <NextBatchButton />
            </div>
          )
        }
        add={!batch.on && <QuickAdd key="next" />}
      >
        <NextBody now={now} />
      </Page>
    );
  } else if (at === "settings") {
    main =
      settings === undefined ? <Redirect to={settingsUrl()} replace /> : <SettingsMain at={settings} onSignOut={onSignOut} />;
  } else if (at === "done") {
    const any = board.snapshot.tasks.some((t) => t.done_at !== null && board.mine(t) && board.shows(t.folder_id, "tree"));
    const actions = batch.on ? (
      <BatchTools />
    ) : (
      <div className="head-actions">
        <DoneViewSeg />
        {any && doneView === "list" && <BatchButton />}
      </div>
    );
    main = (
      <Page title={batch.on ? batchTitle(batch.tasks.length) : tr("已完成")} actions={actions}>
        {doneView === "recap" ? <RecapBody now={now} /> : <DoneBody now={now} />}
      </Page>
    );
  } else if (added !== undefined) {
    main = (
      <Page key={location} title={tr("新添加的事项")}>
        <AddedBody change={added} now={now} />
      </Page>
    );
  } else if (at === "calendar") {
    main = <CalendarPage now={now} />;
  } else if (at === "plugin") {
    // Turned off here or removed meanwhile, say.
    const names = levelNames(pluginPage ? said(pluginPage.page.title) : "", levels);
    main = pluginPage ? (
      <Page
        title={names.at(-1)}
        crumbs={levels && <LevelCrumbs names={names} levels={levels} />}
        actions={
          <div className="head-actions">
            <PluginSettingsButton of={pluginPage} />
          </div>
        }
        scroll={false}
      >
        <PluginPageBody of={pluginPage} onLevels={setLevels} />
      </Page>
    ) : (
      <Redirect to={home} replace />
    );
  } else if (at !== "root" && !board.inTree(at)) {
    main = <Redirect to="/folders" replace />;
  } else {
    const f = at === "root" ? null : board.folder(at)!;
    const id = f?.id ?? null;
    const title = batch.on ? batchTitle(batch.tasks.length) : board.folderName(id);
    const actions = batch.on ? (
      <BatchTools />
    ) : (
      <div className="head-actions">
        <SharedWith folder={id} />
        <FolderViewSeg folder={id} />
        <FolderMenu folder={id} />
      </div>
    );
    const by = f && sharer(board, f.id);
    const viewing = !board.editable(id) && tr(" · 只读");
    const crumbs = by ? (
      tr("{{v1}} 共享{{v2}}", { v1: board.name(by), v2: viewing || "" })
    ) : (
      f && (
        <>
          <Crumbs board={board} folder={f.parent_id} go={(to) => navigate(folderUrl(to))} />
          {viewing}
        </>
      )
    );
    const icon = !batch.on && styled(board, id) && <FolderGlyph board={board} id={id} size={24} className="title-ic" />;
    const description = f && !batch.on && <FolderDescription key={`${f.id} description`} folder={f} />;
    main =
      view === "graph" ? (
        <Page title={title} icon={icon} crumbs={crumbs} actions={actions} description={description} scroll={false}>
          <FolderGraph folder={id} across now={now} />
        </Page>
      ) : typeof view !== "string" ? (
        <Page title={title} icon={icon} crumbs={crumbs} actions={actions} description={description} add={!batch.on && !viewing && <QuickAdd key={at} folder={id} />} scroll={false}>
          <PluginViewBody of={view} folder={f!.id} />
        </Page>
      ) : (
        <Page title={title} icon={icon} crumbs={crumbs} actions={actions} description={description} add={!batch.on && !viewing && <QuickAdd key={at} folder={id} />}>
          <FolderBody key={at} folder={id} now={now} />
        </Page>
      );
  }

  const label = tr("{{v1}}左侧栏", { v1: sideOpen ? tr("收起") : tr("展开") });
  return (
    <div
      className={`desk-cols${three ? "" : " over"}${sideOpen ? "" : " side-closed"}${open ? "" : " pane-closed"}${columns.dragging ? " resizing" : ""}`}
      style={{ "--sidebar": `${columns.shown.sidebar}px`, "--pane": `${columns.shown.pane}px` }}
      onTransitionEnd={(e) => (e.target === e.currentTarget || e.target === pane.current) && !open && setShown(null)}
    >
      <Sidebar at={query.trim() ? null : at === "plugin" ? location : at} query={query} setQuery={search} field={field} />
      <main
        className={`main${batch.on ? " choosing" : ""}`}
        inert={covering}
        onClick={(e) => blank(e) && close()}
        onContextMenu={(e) => blank(e) && !inSelection(e.target as Node) && close()}
      >
        {sideOpen && <div className="col-edge sidebar-edge" {...columns.edge("sidebar")} />}
        <div className="main-tools" data-tauri-drag-region="deep">
          <Tip label={label}>
            <button className="icon-btn" onClick={() => setSideOpen(!sideOpen)} aria-pressed={sideOpen}>
              <Icon of={PanelLeft} />
            </button>
          </Tip>
        </div>
        {/* Each place a page of its own, which fades in. */}
        <Fragment key={query.trim() ? "search" : `${at}${listing === undefined ? "" : " attachments"} ${settings?.section} ${settings?.channel} ${settings?.plugin?.id} ${view}`}>{main}</Fragment>
      </main>
      {!three && <div className={`pane-scrim${covering ? " on" : ""}`} onClick={close} />}
      {open && <div className="col-edge pane-edge" {...columns.edge("pane")} />}
      <aside ref={pane} className="detail-pane" inert={!open}>
        <div className="pane-inner">{shown && <Detail key={shown} id={shown} now={now} closing={!open} onClose={close} />}</div>
      </aside>
    </div>
  );
}

/** The attachments of a folder, or the root's, its path over the title (docs/ui/attachments.md#附件页). */
function AttachmentsPage({ folder }: { folder: FolderId | null }) {
  const { board } = useView();
  const [, navigate] = useLocation();
  const [kind, setKind] = useState<AttachmentKind>("all");
  return (
    <Page
      title={tr("附件")}
      crumbs={<Crumbs board={board} folder={folder} go={(to) => navigate(folderUrl(to))} />}
      actions={
        <div className="head-actions">
          <KindSeg kind={kind} onChange={setKind} />
        </div>
      }
    >
      <AttachmentsBody folder={folder} kind={kind} />
    </Page>
  );
}

function CalendarPage({ now }: { now: Date }) {
  const [view, setView] = useCalendarView();
  const pick = useCalendarPick(now, view);
  const [titled] = useMonthTitles();
  // Where the month and the buttons beside it go: the title row, the month the title, to leave the
  // calendar the height.
  const [head, setHead] = useState<HTMLDivElement | null>(null);
  return (
    <Page
      actions={
        <>
          <div ref={setHead} className="head-bar" />
          <div className="head-actions">
            <CalendarViewSeg />
          </div>
        </>
      }
      add={<QuickAdd key="calendar" on={pick.picked} at={pick.at} writing={pick.writing} hide={view === "year"} onDay={pick.pick} />}
      narrow={view !== "time" && !(view === "month" && titled) ? "calendar" : undefined}
    >
      <CalendarBody now={now} view={view} onView={setView} pick={pick} head={head} />
    </Page>
  );
}

/** A page of the settings, with the way back to the one above it. */
function SettingsMain({ at, onSignOut }: { at: SettingsAt; onSignOut(): void }) {
  const { title, up } = settingsHead(at);
  return (
    <Page
      title={title}
      crumbs={
        up && (
          <Link className="crumb-back" to={up[0]}>
            <Icon of={Back} size={16} />
            {up[1]}
          </Link>
        )
      }
      narrow="settings"
    >
      <SettingsPage at={at} onSignOut={onSignOut} />
    </Page>
  );
}

/** A page in the middle column; `narrow`, its title above the one column of the settings, or of the
 * calendar, a little wider. With no `title`, its `actions` hold one. */
function Page(p: {
  title?: string;
  /** Before the title: a folder's, when it has a colour or icon chosen. */
  icon?: ReactNode;
  crumbs?: ReactNode;
  actions?: ReactNode;
  /** Under the title: a folder's description. */
  description?: ReactNode;
  add?: ReactNode;
  scroll?: boolean;
  narrow?: "settings" | "calendar";
  children: ReactNode;
}) {
  const { title, icon, crumbs, actions, description, add, scroll = true, children } = p;
  return (
    <>
      <header className={`main-head${p.narrow ? " narrow" : ""}${p.narrow === "calendar" ? " cal-narrow" : ""}`} data-tauri-drag-region="deep">
        {title !== undefined && (
          <div>
            <div className="crumbs">{crumbs}</div>
            <h1 className="main-title">
              {icon}
              {title}
            </h1>
          </div>
        )}
        {actions}
      </header>
      {description}
      {add}
      {scroll ? <div className="main-scroll">{children}</div> : children}
    </>
  );
}

/** `at`, where the middle column is: a folder, a page of NextTodo's own, or the address of a plugin's page. */
function Sidebar({ at, query, setQuery, field }: { at: FolderId | "next" | "done" | "calendar" | "root" | "settings" | null; query: string; setQuery(q: string): void; field: RefObject<HTMLInputElement | null> }) {
  const { board } = useView();
  const { bar, more, shown } = usePages("");
  const showing = new Set([...shown.bar, ...shown.more].map(pageKey));
  const moreOpen = !useClosedGroups(board.me).has("sidebar-more");
  const listed = useFilter(board, "next");
  const [, navigate] = useLocation();
  const collapsed = useClosedFolders(board.me);
  // Folded all the way, whether or not the root is: folding them all leaves it open, showing the first level.
  const nested = board.folderTree().filter((f) => f !== null && board.subfolders(f).length > 0);
  const folded = nested.every((f) => collapsed.has(f));
  const go = (to: string) => {
    setQuery("");
    navigate(to);
  };
  // A page's items, as the tab bar has them: “接下来” bringing 已完成 along, in its place when it is off; none for 文件夹
  // and 设置, which stay where they are.
  const item = (on: boolean, to: string, icon: ReactNode, title: string, count?: number) => (
    <button key={to} className={`sb-item${on ? " on" : ""}`} onClick={() => go(to)}>
      <span className="tw" />
      {icon}
      <span>{title}</span>
      {count !== undefined && <span className="count">{count}</span>}
    </button>
  );
  const items = (p: Page) =>
    p === "next" ? (
      <Fragment key={p}>
        {showing.has(p) && item(at === "next", "/", <PageIcon p={p} size={18} />, pageTitle(p), readyIn(board, listed).length)}
        {item(at === "done", "/done", <Icon of={Done} size={18} />, tr("已完成"))}
      </Fragment>
    ) : (
      p !== "folders" && p !== "settings" && showing.has(pageKey(p)) && item(at === (typeof p === "string" ? p : pageUrl(p)), pageUrl(p), <PageIcon p={p} size={18} />, pageTitle(p))
    );
  const scroll = useRef<HTMLDivElement>(null);
  const place = usePlaceFolder();
  useTreeDrag(scroll, {
    canPlace: (folder, parent) => board.canMove(folder, parent),
    place,
    unfold: (id) => setFolderClosed(board.me, id, false),
  });
  // The root first, with the folders inside it; then each folder others share with the user, which
  // stays where it is, with who shares it.
  const tree = (id: FolderId | null, parent: FolderId | null, depth: number): ReactNode => {
    const kids = board.subfolders(id);
    const open = !collapsed.has(id);
    const count = board.within(id).filter((t) => t.done_at === null).length;
    const theirs = id && sharer(board, id);
    return (
      <div key={id ?? "root"}>
        <FolderContextMenu folder={id}>
          <button
            className={`sb-item${at === (id ?? "root") ? " on" : ""}`}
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
    <nav className="sidebar">
      <div className="sb-inner">
        <div className="sb-head" data-tauri-drag-region="deep">
          <span className="brand">
            <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
            NextTodo
          </span>
        </div>
        <label className="search">
          <Icon of={Search} size={18} />
          <input ref={field} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索")} autoComplete="off" />
        </label>
        <div className="sb-scroll" ref={scroll}>
          {bar.map((e) =>
            e !== MORE ? (
              items(e)
            ) : (
              more.some((p) => items(p)) && (
                <Fragment key={MORE}>
                  <div className="sb-label">
                    <button className="fold-title" aria-expanded={moreOpen} onClick={() => setGroupClosed(board.me, "sidebar-more", moreOpen)}>
                      {tr("更多")}
                      <span className="chev">
                        <Icon of={ChevronDown} size={16} />
                      </span>
                    </button>
                  </div>
                  <Fold open={moreOpen}>{more.map(items)}</Fold>
                </Fragment>
              )
            ),
          )}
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
        <div className="sb-foot">
          {local.inLocalMode() ? <LocalFoot on={at === "settings"} go={go} /> : <Foot on={at === "settings"} go={go} sub={null} />}
        </div>
      </div>
    </nav>
  );
}

/** The sidebar's bottom row: the user, who opens the settings, and the lock. */
function Foot({ on, go, sub, children }: { on: boolean; go(to: string): void; sub: { text: string; warn: boolean } | null; children?: ReactNode }) {
  const { pending } = useView();
  const { user } = useSession();
  const connection = useConnection();
  const lock = usePrivacyLock();
  return (
    <>
      <button className={`sb-user${on ? " on" : ""}`} onClick={() => go(settingsUrl())}>
        <span className="avatar">{[...user.display_name][0]}</span>
        <span className="folder-main">
          <span>{user.display_name}</span>
          {connection === "offline" ? (
            <span className="folder-sub">{pending ? tr("离线，{{count}} 项改动待同步", { count: pending }) : tr("离线")}</span>
          ) : (
            <span className={`folder-sub${sub?.warn ? " warn" : ""}`}>{sub?.text ?? tr("账号和设置")}</span>
          )}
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
