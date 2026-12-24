// “页面” in the settings (docs/ui/pages.md#排列): the pages, in which part, in what order, which are shown; and saved
// filters made pages, common ones or the user's own.

import { Pencil } from "lucide-react";
import { Switch as Toggle } from "radix-ui";
import { type ReactNode, useId, useRef, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import type { Filter } from "../api/types/Filter";
import { cutFilterName } from "../domain/text";
import { ALL, MAX_FILTERS, type NextFilter, type PagedFilter, filterName, keptFilter, pickedBy, sameFilter, savedFilter } from "../next-filter";
import { useBuiltIn, usePrefs, useSetPrefs, useView } from "../session";
import { Action, Switch } from "../ui/controls";
import { Modal, Tip, useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { Ellipsis, Icon } from "../ui/icons";
import { moved, nearest, useRowDrag } from "./drag";
import { EditFilter, FilterPanel, checkNew } from "./filter";
import { NameInput } from "./name-field";
import { MAX, MORE, TAB, arrangedAs, isPanelKey, placesOf } from "./page-order";
import { type Entry, PageIcon, isPanel, isPlugins, pageKey, pageTitle, usePages, usePlacePage } from "./pages";
import { PluginIcon, named } from "./PluginPages";
import { useKeptPanels } from "./PluginPanels";
import { installedName, said, useTurn } from "./plugin-switches";
import { tr } from "../i18n";

export function PageSettings() {
  const wide = useWide();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      <PageRows onEdit={(f) => setEditing(f.name)} />
      <p className="group-note">{wide ? tr("拖动可调整顺序。仅对这台设备生效") : tr("长按拖动：拖到上面就放进底部栏。左栏里有全部页面，按这里的顺序。仅对这台设备生效")}</p>
      <div className="group settings">
        <Action label={tr("添加筛选页面")} onClick={() => setAdding(true)} />
      </div>
      {adding && <AddPages onClose={() => setAdding(false)} />}
      {editing !== null && <EditFilter name={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function PageRows({ onEdit }: { onEdit(f: PagedFilter): void }) {
  const { board } = useView();
  const wide = useWide();
  const { bar, more, tab, kept, change, here } = usePages();
  const [{ hidden: off }, keepPanels] = useKeptPanels();
  const { snack } = useFeedback();
  const [next, calendar] = [useBuiltIn("next"), useBuiltIn("calendar")];
  const [turnNext, turnCalendar] = [useTurn("next"), useTurn("calendar")];
  const list = useRef<HTMLDivElement>(null);
  const barKeys = bar.map(pageKey);
  const moreKeys = more.map(pageKey);
  // The headings are the rows without keys.
  const rows = [null, ...barKeys, null, ...moreKeys];
  const placesFor = (from: number) => placesOf(barKeys, moreKeys, from, wide, tab).map((at) => ({ at, rows: () => moved(rows.length, from, Math.max(at, 1)) }));
  useRowDrag(list, ".row", {
    places: placesFor,
    drop(from, to) {
      const places = placesFor(from);
      // Up on the tab bar, which takes no panel, or is full.
      if (to < places[0].at) return void snack(isPanelKey(rows[from]!) ? tr("面板只能放在左栏") : tr("底部栏最多 {{MAX}} 项，请先拖出一项", { MAX }));
      if (to > places.at(-1)!.at) return;
      const now = nearest(places, to).rows().map((i) => rows[i]);
      const heading = now.indexOf(null, 1);
      change(arrangedAs(kept, here, { bar: now.slice(1, heading) as string[], more: now.slice(heading + 1) as string[] }));
    },
    canInto: () => false,
    into() {},
  });
  const show = (key: string, on: boolean) => change({ hidden: on ? kept.hidden.filter((k) => k !== key) : [...kept.hidden, key] });
  const row = (e: Entry) => {
    if (e === MORE) return <Plain key={MORE} icon={<Icon of={Ellipsis} size={20} />} label={tr("更多")} />;
    if (e === TAB) return <Switch key={TAB} icon={<Icon of={Ellipsis} size={20} />} label={tr("更多")} sub={tr("上次打开的页面，再点弹出其余的")} on={tab} onChange={(on) => change({ tab: on })} />;
    if (isPanel(e)) {
      const { manifest } = e.plugin.package!;
      return (
        <Switch
          key={pageKey(e)}
          icon={<PluginIcon k={e.plugin.package!} path={manifest.icon} />}
          label={installedName(manifest)}
          sub={e.panel.description ? said(e.panel.description) : tr("左栏中的面板")}
          on={!off.includes(e.key)}
          onChange={(on) => keepPanels({ hidden: on ? off.filter((k) => k !== e.key) : [...off, e.key] })}
        />
      );
    }
    const icon = <PageIcon p={e} size={20} />;
    if (e === "next") return <Switch key={e} icon={icon} label={pageTitle(e)} on={next} onChange={turnNext} />;
    if (e === "calendar") return <Switch key={e} icon={icon} label={pageTitle(e)} on={calendar} onChange={turnCalendar} />;
    if (typeof e === "string") return <Plain key={e} icon={icon} label={pageTitle(e)} />;
    const key = pageKey(e);
    const shown = { on: !kept.hidden.includes(key), onChange: (on: boolean) => show(key, on) };
    if (!isPlugins(e)) return <FilterRow key={key} icon={icon} f={e} sub={pickedBy(board, e)} {...shown} onEdit={() => onEdit(e)} />;
    const { title, name } = named(e);
    return <Switch key={key} icon={icon} label={title} sub={name === title ? undefined : name} {...shown} />;
  };
  const empty = <p className="part-empty">{tr("暂无页面，可拖到此处")}</p>;
  return (
    <div className="group settings reorderable" ref={list}>
      <div className="row part" data-fixed="">
        {wide ? tr("左栏") : tr("底部栏")}
        {!wide && <small>{tr("最多 {{MAX}} 项", { MAX })}</small>}
      </div>
      {bar.map(row)}
      {bar.length === 0 && empty}
      <div className="row part" data-fixed="">
        {wide || tab ? tr("更多") : tr("只在左栏")}
      </div>
      {more.map(row)}
      {more.length === 0 && empty}
    </div>
  );
}

/** A row without a switch: a page that is always there. */
function Plain({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="row">
      <div className="row-inner">
        {icon}
        <span className="folder-main">
          <span>{label}</span>
        </span>
      </div>
    </div>
  );
}

/** The row of filter `f`'s page: its name turns it as the other rows do, the button beside the switch edits it. */
function FilterRow({ icon, f, sub, on, onChange, onEdit }: { icon: ReactNode; f: PagedFilter; sub?: string; on: boolean; onChange(on: boolean): void; onEdit(): void }) {
  const id = useId();
  return (
    <div className="row">
      <div className="row-inner">
        {icon}
        <label className="folder-main" htmlFor={id}>
          <span>{f.name}</span>
          {sub && <span className="folder-sub">{sub}</span>}
        </label>
        <Tip label={tr("编辑“{{name}}”", { name: f.name })}>
          <button className="icon-btn" onClick={onEdit}>
            <Icon of={Pencil} size={18} />
          </button>
        </Tip>
        <Toggle.Root id={id} className="switch" checked={on} onCheckedChange={onChange}>
          <Toggle.Thumb />
        </Toggle.Root>
      </div>
    </div>
  );
}

/** What many go by, to be made pages at a tap (docs/ui/pages.md#添加), each with what it lists. */
const COMMON: [Filter, string][] = [
  [{ name: tr("今天"), due: "today" }, tr("已逾期和今天截止的")],
  [{ name: tr("明天"), due: "tomorrow" }, tr("明天截止的")],
  [{ name: tr("7 天内"), due: "week" }, tr("7 天内截止的，按天分组")],
  [{ name: tr("收集箱"), direct: true }, tr("直接放在根目录、还没归类的")],
  [{ name: tr("等待中"), state: "waiting" }, tr("等前置完成、没到可做时间，或已暂停的")],
  [{ name: tr("很久没动"), idle: 30 }, tr("30 天没有改动过的")],
];

/** Keeps filter `f` as a page, or one kept by its name already; whether it is. */
function useAddPage() {
  const saved = usePrefs().filters ?? [];
  const setPrefs = useSetPrefs();
  const place = usePlacePage();
  const { snack } = useFeedback();
  return (f: Filter) => {
    const kept = saved.some((x) => x.name === f.name);
    if (!kept && saved.length >= MAX_FILTERS) {
      snack(tr("最多保存 {{MAX_FILTERS}} 个筛选", { MAX_FILTERS }));
      return false;
    }
    const page = uuidv7();
    if (!setPrefs({ filters: kept ? saved.map((x) => (x.name === f.name ? { ...x, page } : x)) : [...saved, { ...f, page }] })) return false;
    place(page);
    snack(tr("已将“{{name}}”添加到左栏", { name: f.name }));
    return true;
  };
}

function AddPages({ onClose }: { onClose(): void }) {
  const { board } = useView();
  const saved = usePrefs().filters ?? [];
  const add = useAddPage();
  const [making, setMaking] = useState(false);
  if (making) return <NewPage onBack={() => setMaking(false)} onClose={onClose} />;
  // One kept that picks the same is offered by its own name, or is a page already.
  const common = COMMON.filter(([f]) => !saved.some((x) => sameFilter(savedFilter(board, x), savedFilter(board, f))));
  const others = saved.filter((f) => !f.page);
  /** Beside another filter so named, numbered. */
  const free = (name: string, n = 1): string => {
    const numbered = n > 1 ? `${name} ${n}` : name;
    return saved.some((x) => x.name === numbered) ? free(name, n + 1) : numbered;
  };
  const row = (f: Filter, sub: string | undefined, onClick: () => void) => (
    <button key={f.name} className="row" onClick={onClick}>
      <div className="row-inner">
        <PageIcon p={{ ...f, page: "" }} size={20} />
        <span className="folder-main">
          <span>{f.name}</span>
          {sub && <span className="folder-sub">{sub}</span>}
        </span>
      </div>
    </button>
  );
  return (
    <Modal title={tr("添加筛选页面")} onClose={onClose}>
      {common.length > 0 && (
        <>
          <h2 className="group-title">{tr("常用")}</h2>
          <div className="group settings">{common.map(([f, sub]) => row(f, sub, () => add({ ...f, name: free(f.name) })))}</div>
        </>
      )}
      {others.length > 0 && (
        <>
          <h2 className="group-title">{tr("保存的筛选")}</h2>
          <div className="group settings">{others.map((f) => row(f, pickedBy(board, f), () => add(f)))}</div>
        </>
      )}
      <div className="group settings">
        <Action label={tr("自定义…")} onClick={() => setMaking(true)} />
      </div>
    </Modal>
  );
}

/** A filter picked anew to be a page, named after what it picks unless the user names it. */
function NewPage({ onBack, onClose }: { onBack(): void; onClose(): void }) {
  const { board } = useView();
  const saved = usePrefs().filters ?? [];
  const add = useAddPage();
  const [filter, setFilter] = useState<NextFilter>(ALL);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const named = cutFilterName(filterName(board, filter, [], true) || tr("全部"));
  const submit = () => {
    const c = checkNew(name.trim() ? name : named, saved);
    if (!c.ok) return setError(c.error);
    if (add({ name: c.value, ...keptFilter(filter) })) onClose();
  };
  return (
    <FilterPanel
      title={tr("自定义筛选页面")}
      filter={filter}
      set={(to) => setFilter({ ...filter, ...to })}
      due
      byBadges
      more
      head={
        <NameInput value={name} placeholder={named} error={error} onText={(s) => (setName(s), setError(""))} />
      }
      footer={
        <>
          <button type="button" className="text-btn" onClick={onBack}>
            {tr("取消")}
          </button>
          <button type="button" className="filled-btn" onClick={submit}>
            {tr("添加")}
          </button>
        </>
      }
      onBack={onBack}
      onClose={onClose}
    />
  );
}
