// What “接下来” and the calendar list, by folder, by the star, by tag and by plugins' badges (docs/ui/next.md#接下来的筛选,
// docs/design/tags.md#星标, docs/design/tags.md#筛选, docs/design/plugins/runtime.md): the button in their title rows, its panel, and the
// filters kept to switch to.

import { ChevronRight, Pencil } from "lucide-react";
import { Fragment, type ReactNode, useId, useState } from "react";
import type { Filter } from "../api/types/Filter";
import type { FolderId } from "../api/types/FolderId";
import type { Plugin } from "../api/types/Plugin";
import type { PluginBadge } from "../api/types/PluginBadge";
import type { Tag } from "../api/types/Tag";
import type { TagGroup } from "../api/types/TagGroup";
import { cmp } from "../domain/board";
import { holds } from "../domain/search";
import { grouped } from "../domain/tags";
import { checkFilterName } from "../domain/text";
import { widgetLabel } from "../desktop";
import {
  ALL,
  type BadgePicks,
  type FilterPage,
  type FolderPicks,
  MAX_FILTERS,
  NO_FILTER,
  type NextFilter,
  type Shown,
  type Ticks,
  type Within,
  badgeFilters,
  filterName,
  filterParts,
  keptFilter,
  listTick,
  narrows,
  savedFilter,
  savedOne,
  setFilter,
  setShown,
  setWithin,
  tickList,
  useFilter,
  useShown,
  useWithin,
  withinName,
} from "../next-filter";
import { usePaused } from "../plugins/safety";
import { usePrefs, useSetPrefs, useView } from "../session";
import { CheckRow, Seg, Switch } from "../ui/controls";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { Fold, FoldTitle } from "../ui/fold";
import { useReveal } from "../ui/reveal";
import { Icon, ListFilter, Plus, Search, X } from "../ui/icons";
import { type FilterGroup, setGroupClosed, useClosedGroups } from "./closed-groups";
import { BadgeTag } from "./badges";
import { FolderCheckRows, folderGroups } from "./pickers";
import { said } from "./plugin-switches";
import { TagDot, useTagColor, useTags } from "./tags";
import { tr } from "../i18n";

/** More tags than this, the panel can search them. */
const SEARCHED = 12;

/** What a phone's “接下来” is filtered by, under its title, whose row has no room for it; a tap lets all through again. */
export function FilterNote() {
  const { board } = useView();
  const filter = useFilter(board, "next");
  const saved = usePrefs().filters ?? [];
  if (!narrows(filter)) return null;
  const name = filterName(board, filter, saved, true);
  return (
    <Tip label={tr("取消筛选“{{name}}”", { name })}>
      <button className="next-filter filter-note" onClick={() => setFilter(board.me, "next", NO_FILTER)}>
        <span>{name}</span>
        <Icon of={X} size={16} />
      </button>
    </Tip>
  );
}

/** The button of `page`'s filter: an icon while it lets everything through, else a pill naming what it
 * picks; `bare`, as on a phone, an icon on the pill's tint while it filters. `small` among the calendar's
 * small buttons. */
export function FilterButton({ page, bare = false, small = false }: { page: FilterPage; bare?: boolean; small?: boolean }) {
  const { board } = useView();
  const filter = useFilter(board, page);
  const saved = usePrefs().filters ?? [];
  // A “接下来” widget's, by when its tasks are due too: none elsewhere.
  const widget = page === "next" ? widgetLabel : null;
  const kept = useWithin(board.me);
  const within = widget ? kept : undefined;
  // The calendar's, what it leaves out besides; not a desktop widget's, which has no such choice.
  const later = useShown(board.me, "later") || page !== "calendar";
  const ended = useShown(board.me, "ended") || page !== "calendar";
  const left = [!later && tr("不含之后的几次"), !ended && tr("不含已完成")].filter(Boolean);
  const [open, setOpen] = useState(false);
  const on = narrows(filter) || within !== undefined || left.length > 0;
  const byBadges = widgetLabel === null;
  const name = [withinName(within), left.join(tr("、")), narrows(filter) && filterName(board, filter, saved, byBadges)].filter(Boolean).join(" · ");
  return (
    <>
      <Tip label={on ? tr("筛选：{{v1}}", { v1: [withinName(within), ...left, ...filterParts(board, filter)].filter(Boolean).join(tr("、")) }) : tr("筛选")}>
        <button className={on && !bare ? "next-filter" : `icon-btn${small ? " sm" : ""}${on ? " filtering" : ""}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Icon of={ListFilter} size={on || small ? 18 : undefined} />
          {on && !bare && <span>{name}</span>}
        </button>
      </Tip>
      {open && (
        <FilterPanel
          filter={filter}
          set={(to) => setFilter(board.me, page, to)}
          within={widget ? { value: within, set: (to) => setWithin(board.me, widget, to) } : undefined}
          besides={page === "calendar" && widgetLabel === null ? { later, ended, set: (part, to) => setShown(board.me, part, to) } : undefined}
          byBadges={byBadges}
          saving
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}


/** The panel picking `filter`'s folders and tags, and `byBadges` the plugins' badges, each change `set`;
 * with the filters kept to switch to, and to keep it as one, when `saving`; above them, for a “接下来” widget, by when its tasks are due,
 * `within` (docs/android/widgets.md#小组件的设置), for the calendar what it shows `besides`
 * (docs/ui/calendar.md). */
export function FilterPanel({
  filter,
  set,
  saving = false,
  byBadges = false,
  within,
  besides,
  head,
  onClose,
}: {
  filter: NextFilter;
  set(to: Partial<NextFilter>): void;
  saving?: boolean;
  byBadges?: boolean;
  within?: { value: Within | undefined; set(to: Within | undefined): void };
  besides?: { later: boolean; ended: boolean; set(part: Shown, on: boolean): void };
  /** What goes above it all: a widget's name. */
  head?: ReactNode;
  onClose(): void;
}) {
  const { board } = useView();
  const prefs = usePrefs();
  const saved = saving ? (prefs.filters ?? []) : [];
  const setPrefs = useSetPrefs();
  const { prompt, snack } = useFeedback();
  const tags = useTags();
  const styles = prefs.tag_styles ?? [];
  const color = useTagColor();
  const paused = usePaused();
  const plugins = byBadges ? badgeFilters(board, paused) : [];
  const [query, setQuery] = useState("");
  // The lists with none ticked, as the panel's groups are named: a step on the way to ticking some once all
  // of them are unticked, all of them meanwhile, as when the panel closes so.
  const [none, setNone] = useState<ReadonlySet<FilterGroup>>(new Set());
  const [editing, setEditing] = useState(false);
  const nothing = (list: FilterGroup, is: boolean) => setNone((was) => new Set(is ? [...was, list] : [...was].filter((l) => l !== list)));
  const pickFolders = (to: FolderPicks) => {
    nothing("folders", !to.folders.length);
    set(to.folders.length ? to : { folders: [null], except_folders: [] });
  };
  const pickTags = (to: Ticks<Tag>) => {
    nothing("tags", !to);
    set({ tags: to?.only ?? [], except_tags: to?.except ?? [] });
  };
  const pickBadges = (p: Plugin, to: Ticks<string>) => {
    nothing(`badges:${p.id}`, !to);
    set({ badges: withTexts(filter.badges, p, to?.only ?? []), except_badges: withTexts(filter.except_badges, p, to?.except ?? []) });
  };
  const go = (to: NextFilter) => {
    setNone(new Set());
    set({ badges: undefined, except_badges: undefined, ...to });
  };
  // A kept filter as the panel picks: by badges only where it picks them, those of plugins off here kept too,
  // to count again once they are on.
  const preset = (f: Filter): NextFilter => {
    const { badges, except_badges, ...picked } = savedFilter(board, f);
    return byBadges ? { ...picked, ...(f.badges && { badges: f.badges }), ...(f.except_badges && { except_badges: f.except_badges }) } : picked;
  };
  const kept = savedOne(board, filter, saved, byBadges);
  const save = async () => {
    if (saved.length >= MAX_FILTERS) return snack(tr("最多保存 {{MAX_FILTERS}} 个筛选", { MAX_FILTERS }));
    const name = await prompt({
      title: tr("保存筛选"),
      label: tr("名字"),
      value: filterName(board, filter, [], byBadges),
      ok: tr("保存"),
      check: (s) => {
        const c = checkFilterName(s);
        return c.ok && saved.some((f) => f.name === c.value) ? { ok: false, error: tr("已有同名的筛选") } : c;
      },
    });
    if (name !== null) setPrefs({ filters: [...saved, { name, ...keptFilter(filter) }] });
  };
  if (editing) return <KeptFilters onBack={() => setEditing(false)} onClose={onClose} />;

  // By group and in order; those ticked that no task has now are listed too, last; unticked, they go.
  const uses = new Map(tags.map((u) => [u.name, u.all]));
  const groups = grouped(tags, styles).map(([g, list]): [TagGroup | null, Tag[]] => [g, list.map((u) => u.name)]);
  const gone = [...filter.tags, ...filter.except_tags].filter((g) => !uses.has(g));
  if (gone.length) groups[groups.length - 1][1].push(...gone);
  const listed = groups.flatMap(([, names]) => names);
  const titled = groups.length > 1;
  const typed = query.trim().replace(/^#/, "");
  const shown = listed.filter((g) => holds(g, typed));
  const tagTicks: Ticks<Tag> = none.has("tags") ? null : { only: filter.tags, except: filter.except_tags };
  const tagRow = (g: Tag) => {
    const ticked = listTick(tagTicks, [g]);
    return (
      <CheckRow key={g} ticked={ticked} onTick={() => pickTags(tickList(tagTicks, [g], !ticked))} only={alone(tagTicks, [g], pickTags)} name={`#${g}`}>
        <TagDot hex={color(g)} />
        <span className="folder-main">
          <span>#{g}</span>
          {!uses.get(g) && <span className="folder-sub">{tr("暂无事项")}</span>}
        </span>
      </CheckRow>
    );
  };
  // A group's name ticks all of it, or, all ticked, none.
  const groupRow = (group: TagGroup | null, names: Tag[]) => {
    const ticked = listTick(tagTicks, names);
    return (
      <CheckRow className="tag-group-row" ticked={ticked} onTick={() => pickTags(tickList(tagTicks, names, ticked !== true))} only={alone(tagTicks, names, pickTags)} name={group ?? tr("未分组")}>
        <span className="folder-main">{group ?? tr("未分组")}</span>
      </CheckRow>
    );
  };
  const chosen = none.has("folders") ? { folders: [], except_folders: [] } : filter;
  const { mine, theirs } = folderGroups(board);
  const among = (list: readonly (FolderId | null)[]) => (f: FolderId | null) => f !== null && list.includes(f);
  return (
    <Modal title={tr("筛选")} onClose={onClose}>
      {head}
      {within && (
        <div className="field">
          <span>{tr("截止")}</span>
          <Seg
            label={tr("截止")}
            items={[
              ["all", tr("全部")],
              ["7", tr("7 天内")],
              ["0", tr("今天")],
            ]}
            value={within.value === undefined ? "all" : String(within.value)}
            onChange={(v) => within.set(v === "all" ? undefined : (Number(v) as Within))}
          />
        </div>
      )}
      {besides && (
        <section className="filter-besides">
          <h2 className="group-title">{tr("显示")}</h2>
          <div className="group">
            <Switch label={tr("重复事项之后的几次")} on={besides.later} onChange={(on) => besides.set("later", on)} />
            <Switch label={tr("已完成的事项")} on={besides.ended} onChange={(on) => besides.set("ended", on)} />
          </div>
        </section>
      )}
      <div className="kept-filters">
        <button className={`chip${narrows(filter) || none.size ? "" : " on"}`} onClick={() => go(ALL)}>
          {tr("全部")}
        </button>
        {saved.map((f) => (
          <button key={f.name} className={`chip${f === kept && !none.size ? " on" : ""}`} onClick={() => go(preset(f))}>
            <span>{f.name}</span>
          </button>
        ))}
        {saving && narrows(filter) && !kept && !none.size && (
          <button className="chip" onClick={() => void save()}>
            <Icon of={Plus} size={16} />
            {tr("保存")}
          </button>
        )}
        {saved.length > 0 && (
          <button className="chip" onClick={() => setEditing(true)}>
            <Icon of={Pencil} size={16} />
            {tr("编辑")}
          </button>
        )}
      </div>
      <div className="group filter-starred">
        <Switch label={tr("只看标星")} on={filter.starred} onChange={(starred) => set({ starred })} />
      </div>
      <p className="group-note">{tr("点名称只看这一项，点右边的方框增减")}</p>
      {listed.length > 0 && (
        <FilterSection group="tags" label={tr("标签")} ticked={tagTicks?.only.length ?? 0} out={tagTicks?.except.length ?? 0}>
          {listed.length > SEARCHED && (
            <label className="search">
              <Icon of={Search} size={18} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索标签")} autoComplete="off" />
            </label>
          )}
          {typed && shown.length > 0 ? (
            <div className="group tag-rows">{shown.map(tagRow)}</div>
          ) : !typed ? (
            <div className="group tag-rows">
              <AllRow label={tr("全部标签")} ticks={tagTicks} set={pickTags} />
              {groups.map(
                ([group, names]) =>
                  names.length > 0 && (
                    <Fragment key={group ?? ""}>
                      {titled && groupRow(group, names)}
                      {names.map(tagRow)}
                    </Fragment>
                  ),
              )}
            </div>
          ) : (
            <p className="empty">{tr("未找到名称包含“{{v1}}”的标签。", { v1: query.trim() })}</p>
          )}
        </FilterSection>
      )}
      {plugins.map((p) => (
        <BadgeSection
          key={p.id}
          plugin={p}
          ticks={none.has(`badges:${p.id}`) ? null : { only: filter.badges?.[p.id] ?? [], except: filter.except_badges?.[p.id] ?? [] }}
          set={(to) => pickBadges(p, to)}
        />
      ))}
      {/* The root ticked is no folder picked: all of them. */}
      <FilterSection group="folders" label={tr("文件夹")} ticked={chosen.folders.filter(among(mine)).length} out={chosen.except_folders.filter(among(mine)).length}>
        <FolderCheckRows folders={mine} picks={chosen} only onChange={pickFolders} />
      </FilterSection>
      {theirs.length > 0 && (
        <FilterSection group="shared" label={tr("共享给我")} ticked={chosen.folders.filter(among(theirs)).length} out={chosen.except_folders.filter(among(theirs)).length}>
          <FolderCheckRows folders={theirs} picks={chosen} only onChange={pickFolders} />
        </FilterSection>
      )}
    </Modal>
  );
}

/** `badges` with plugin `p`'s `texts` instead; none when none is left. */
function withTexts(badges: BadgePicks = {}, p: Plugin, texts: string[]) {
  const { [p.id]: _, ...rest } = badges;
  const to = texts.length ? { ...rest, [p.id]: texts } : rest;
  return Object.keys(to).length ? to : undefined;
}

/** How a name in a list of tags or badges picks `xs` by themselves, or, picked so already, all again. */
function alone<T>(ticks: Ticks<T>, xs: T[], set: (to: Ticks<T>) => void) {
  const on = ticks?.only.length === xs.length && !ticks.except.length && xs.every((x) => ticks.only.includes(x));
  return { on, pick: () => set({ only: on ? [] : xs, except: [] }) };
}

/** The first row of a list of tags or badges, `label`, all of them: ticked, it is all, unticked none, and
 * half ticked while some are left out or only some picked. */
function AllRow<T>({ label, ticks, set }: { label: string; ticks: Ticks<T>; set(to: Ticks<T>): void }) {
  const ticked = ticks !== null && ((!ticks.only.length && !ticks.except.length) || "mixed");
  return (
    <CheckRow ticked={ticked} onTick={() => set(ticked === true ? null : { only: [], except: [] })} only={{ on: ticked === true, pick: () => set({ only: [], except: [] }) }} name={label}>
      <span className="folder-main">
        <span>{label}</span>
      </span>
    </CheckRow>
  );
}

/** Plugin `plugin`'s group, its badges on the tasks the user sees, a text once, by the smallest rank among
 * them, then by text; those picked or taken out that no task has now listed too, last. */
function BadgeSection({ plugin, ticks, set }: { plugin: Plugin; ticks: Ticks<string>; set(to: Ticks<string>): void }) {
  const { board } = useView();
  const first = new Map<string, PluginBadge>();
  for (const b of board.snapshot.plugin_badges)
    if (b.plugin === plugin.id && board.task(b.task)) {
      const was = first.get(b.text);
      if (!was || (b.rank ?? Infinity) < (was.rank ?? Infinity)) first.set(b.text, b);
    }
  const listed = [...first.values()].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || cmp(a.text, b.text));
  const gone = [...(ticks?.only ?? []), ...(ticks?.except ?? [])].filter((text) => !first.has(text));
  const row = (text: string, badge?: PluginBadge) => {
    const ticked = listTick(ticks, [text]);
    return (
      <CheckRow key={text} ticked={ticked} onTick={() => set(tickList(ticks, [text], !ticked))} only={alone(ticks, [text], set)} name={text}>
        <span className="folder-main">
          {badge ? <BadgeTag badge={badge} /> : <span>{text}</span>}
          {!badge && <span className="folder-sub">{tr("暂无事项")}</span>}
        </span>
      </CheckRow>
    );
  };
  if (!listed.length && !gone.length) return null;
  return (
    <FilterSection group={`badges:${plugin.id}`} label={said(plugin.package!.manifest.name)} ticked={ticks?.only.length ?? 0} out={ticks?.except.length ?? 0}>
      <div className="group tag-rows">
        <AllRow label={tr("全部")} ticks={ticks} set={set} />
        {listed.map((b) => row(b.text, b))}
        {gone.map((text) => row(text))}
      </div>
    </FilterSection>
  );
}

/** A group of the panel, under a title that folds it away and back, as “接下来”'s groups; folded, the
 * title says how many in it are ticked, and how many taken out. */
function FilterSection({ group, label, ticked, out, children }: { group: FilterGroup; label: string; ticked: number; out: number; children: ReactNode }) {
  const { board } = useView();
  const open = !useClosedGroups(board.me).has(group);
  const [section, reveal] = useReveal<HTMLElement>();
  const counts = [ticked > 0 && tr("已选 {{count}} 项", { count: ticked }), out > 0 && tr("排除 {{count}} 项", { count: out })].filter(Boolean);
  return (
    <section ref={section}>
      <FoldTitle
        label={label}
        open={open}
        folded={counts.length ? counts.join(tr("、")) : undefined}
        onToggle={() => {
          setGroupClosed(board.me, group, open);
          if (!open) reveal();
        }}
      />
      <Fold open={open}>{children}</Fold>
    </section>
  );
}

/** The kept filters, a row each to rename or delete it. */
function KeptFilters({ onBack, onClose }: { onBack(): void; onClose(): void }) {
  const { board } = useView();
  const saved = usePrefs().filters ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  if (editing !== null) return <KeptFilter name={editing} onBack={() => setEditing(null)} onClose={onClose} />;
  return (
    <Modal
      title={tr("保存的筛选")}
      onBack={onBack}
      onClose={onClose}
      footer={
        <button className="filled-btn" onClick={onBack}>
          {tr("完成")}
        </button>
      }
    >
      {saved.length > 0 ? (
        <div className="group">
          {saved.map((f) => (
            <button key={f.name} className="row" onClick={() => setEditing(f.name)}>
              <div className="row-inner">
                <span className="folder-main">
                  <span>{f.name}</span>
                  <span className="folder-sub">{filterParts(board, savedFilter(board, f)).join(tr("、")) || tr("全部")}</span>
                </span>
                <span className="chev">
                  <Icon of={ChevronRight} size={18} />
                </span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <p className="empty">{tr("暂无保存的筛选。")}</p>
      )}
    </Modal>
  );
}

/** Kept filter `name`, renamed or deleted; gone meanwhile, on another device say, it says so. */
function KeptFilter({ name, onBack, onClose }: { name: string; onBack(): void; onClose(): void }) {
  const saved = usePrefs().filters ?? [];
  const setPrefs = useSetPrefs();
  const [text, setText] = useState(name);
  const [error, setError] = useState("");
  const put = (to: Filter[]) => setPrefs({ filters: to }) && onBack();
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saved.some((f) => f.name === name)) return setError(tr("该筛选已被删除"));
    const c = checkFilterName(text);
    if (!c.ok) return setError(c.error);
    if (c.value !== name && saved.some((f) => f.name === c.value)) return setError(tr("已有同名的筛选"));
    put(saved.map((f) => (f.name === name ? { ...f, name: c.value } : f)));
  };
  const form = useId();
  return (
    <Modal
      title={tr("编辑筛选")}
      onBack={onBack}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="text-btn danger-text" onClick={() => put(saved.filter((f) => f.name !== name))}>
            {tr("删除")}
          </button>
          <button type="button" className="text-btn" onClick={onBack}>
            {tr("取消")}
          </button>
          <button className="filled-btn" form={form}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <form id={form} onSubmit={save}>
        <label className={`field${error ? " error" : ""}`}>
          {tr("名字")}
          <input value={text} aria-invalid={error ? true : undefined} onChange={(e) => (setText(e.target.value), setError(""))} />
          {error && (
            <span className="hint error-text" role="alert">
              {error}
            </span>
          )}
        </label>
      </form>
    </Modal>
  );
}
