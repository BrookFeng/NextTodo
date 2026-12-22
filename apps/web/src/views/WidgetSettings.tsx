// The widgets' settings: a preview on top, then how they look. On Android those of the home-screen
// widgets (docs/android/widgets.md#小组件的设置); in the desktop app the desktop widget's, shown or not, with the
// same colours (docs/desktop.md#桌面小组件).

import { Check, ChevronRight, Lock, MousePointer2Off, RefreshCw } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Fragment, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocation, useSearchParams } from "wouter";
import { app } from "../api/http";
import { desktopWidget, widgetPageKey } from "../desktop";
import { type Hex, parseHex, roles } from "../domain/color";
import { dueKind, dueLabel, upperFirst } from "../domain/dates";
import { type WidgetDue, type WidgetFolders, type WidgetLook, type WidgetTextSize, type WidgetWeek, widgetColors } from "../domain/widget-look";
import { checkWidgetName } from "../domain/text";
import type { PlacedWidget, WidgetKind } from "../mobile";
import { setWidgetCard, setWidgetFilter } from "../mobile/widgets";
import { NextTodo } from "../native";
import { type WidgetFilter, chosenFilter, readyIn, setFilter, setWithin, useFilter, useWithin, widgetFilter, widgetFilterName } from "../next-filter";
import { useKept } from "../kept";
import { useCountdown, useView, useWeekStart } from "../session";
import { useDark, useNativeLook } from "../theme";
import { ColorPicker } from "../ui/color-picker";
import { Seg, Switch } from "../ui/controls";
import { forUser, Modal, RootContext, SafeAreaContext, Tip, useFeedback } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { composing } from "../ui/keys";
import { Icon, Plus, X } from "../ui/icons";
import { useTapOpens } from "../ui/menu";
import { setDesktopLook, useDesktopLook, useLockedInPlace, useThrough, useWidgetName } from "../widget";
import { setZoom, useZoom } from "../zoom";
import { useTimeGridOn } from "../prefs";
import { FilterPanel } from "./filter";
import { useTaskColor } from "./folder-look";
import { CARDS_PAGE, PAGES, PanelPageIcon, PanelPageName, usePageTitle } from "./Panel";
import { useCardGroups } from "./plugin-cards";
import { installedName } from "./plugin-switches";
import { tr } from "../i18n";
import type { PluginCard } from "../api/types/PluginCard";
import type { Task } from "../api/types/Task";

const SCALES: Record<WidgetTextSize, number> = { small: 0.88, standard: 1, large: 1.15 };

const SIZES: [WidgetTextSize, string][] = [
  ["small", tr("小")],
  ["standard", tr("标准")],
  ["large", tr("大")],
];

type Choice = "system" | "auto" | "white" | "black" | "own";

const SHOWN: [Exclude<WidgetFolders, "auto">, string][] = [
  ["show", tr("显示")],
  ["hide", tr("不显示")],
];

/** The desktop widget's tasks are two lines whatever its size: there `SHOWN` only. */
const FOLDERS: [WidgetFolders, string][] = [["auto", tr("自动")], ...SHOWN];

/** What the colours are chosen from, the same for the Android and the desktop widgets. */
type ColorLook = Pick<WidgetLook, "background" | "opacity" | "text">;

/** Which of `first`, white, black or one's own colour `color` is. */
const choice = (color: string): Choice => (color === "system" || color === "auto" || color === "white" || color === "black" ? color : "own");

/** A colour of one's own to start from, the widgets' green. */
const OWN: Hex = "#1b6b51";

export function WidgetSettings() {
  return app === "desktop" ? <DesktopWidget /> : <AndroidWidgets />;
}

function DesktopWidget() {
  const { snack } = useFeedback();
  const look = useDesktopLook();
  const size = useZoom("widget");
  const [widgets, setWidgets] = useState<Awaited<ReturnType<typeof desktopWidget.list>> | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const widgets = await desktopWidget.list();
        if (active) setWidgets(widgets);
      } catch (e) {
        if (active) snack(forUser(tr("读取桌面小组件的设置"), e));
      }
    };
    const listening = desktopWidget.onChange(() => void refresh()).then(
      (unlisten) => {
        if (active) void refresh();
        return unlisten;
      },
      (e: unknown) => {
        if (active) snack(forUser(tr("监听桌面小组件的变动"), e));
      },
    );
    return () => {
      active = false;
      void listening.then((unlisten) => unlisten?.());
    };
  }, [snack]);
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const grid = useTimeGridOn();
  const [menu, setMenu] = useState(false);
  const tap = useTapOpens(() => setMenu(true));
  const add = (page: string) => void desktopWidget.add(page).catch((e: unknown) => snack(forUser(tr("添加桌面小组件"), e)));
  const dock = (on: boolean) => {
    setWidgets((w) => w && { ...w, dock: on });
    void desktopWidget.dock(on).catch((e: unknown) => {
      setWidgets((w) => w && { ...w, dock: !on });
      snack(forUser(tr("设置贴边收起"), e));
    });
  };
  return (
    <>
      <h2 className="group-title">{tr("桌面上的小组件")}</h2>
      <div className="group settings widget-list">
        {widgets?.labels.map((label) => (
          <DesktopWidgetRow key={label} label={label} />
        ))}
        <DropdownMenu.Root open={menu} onOpenChange={setMenu}>
          <DropdownMenu.Trigger className="row" disabled={!widgets || widgets.full} {...tap.trigger}>
            <span className="row-inner">
              <Icon of={Plus} size={18} />
              <span className="row-name">{tr("添加小组件")}</span>
            </span>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={root}>
            <DropdownMenu.Content className="menu" align="start" sideOffset={4} collisionBoundary={safe} {...tap.content}>
              {PAGES.filter((p) => grid || p.path !== "/calendar/time").map((p) => (
                <DropdownMenu.Item key={p.path} className="menu-item" onSelect={() => add(p.path)}>
                  <Icon of={p.icon} />
                  {p.name}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <p className="group-note">{tr("锁定位置后，小组件无法拖动或改变大小。开启点击穿透后，鼠标将穿过小组件，可操作其下方的桌面；小组件仅供查看。")}</p>
      <div className="group settings">
        <Switch label={tr("贴边收起")} sub={tr("拖到屏幕边缘时收起，鼠标移过去展开")} on={widgets?.dock ?? true} disabled={!widgets} onChange={dock} />
        <Switch label={tr("快速添加栏")} sub={tr("关闭后点按顶部的 + 添加事项")} on={look.quickAdd} onChange={(quickAdd) => setDesktopLook({ ...look, quickAdd })} />
      </div>
      <Preview look={look} dark={useDark()} size={size} head={{ title: true, refresh: false, add: false }} folders={look.folders === "show"} due={look.due} desktop />
      <Colors look={look} change={(to) => setDesktopLook({ ...look, ...to })} />
      <TextSize value={size} onChange={(z) => void setZoom("widget", z).catch((e: unknown) => snack(forUser(tr("设置文字大小"), e)))} />
      <Rows folders={look.folders} items={SHOWN} due={look.due} change={(to) => setDesktopLook({ ...look, ...to })} />
    </>
  );
}

/** A desktop widget: what it shows, and what it lists, tapped to pick that; a folder's page lists the
 * folder, whatever a filter says. */
function DesktopWidgetRow({ label }: { label: string }) {
  const { board } = useView();
  const [kept] = useKept(widgetPageKey(label));
  const path = kept ?? "/";
  const filter = useFilter(board, "next", label);
  // Only a “接下来” one's: kept meanwhile for when it shows that again.
  const range = useWithin(board.me, label);
  const within = path === "/" ? range : undefined;
  const [picking, setPicking] = useState(false);
  const { snack } = useFeedback();
  const remove = () => void desktopWidget.remove(label).catch((e: unknown) => snack(forUser(tr("移除桌面小组件"), e)));
  const [through, setThrough] = useThrough(label);
  const [locked, setLocked] = useLockedInPlace(label);
  const [named, rename] = useWidgetName(label);
  const marks = [through && tr("点击穿透"), locked && tr("锁定位置")].filter(Boolean).join(" · ");
  const filtered = PAGES.some((p) => p.path === path) && path !== CARDS_PAGE;
  const title = usePageTitle();
  const nameField = <NameField name={named ?? undefined} placeholder={title(path)} onName={rename} />;
  return (
    <div className="row">
      <div className="row-inner">
        <PanelPageIcon path={path} />
        <button type="button" className="folder-main" onClick={() => setPicking(true)}>
          <span>{named ?? <PanelPageName path={path} />}</span>
          {filtered ? (
            <span className="folder-sub">
              {widgetFilterName(board, { ...filter, within })}
              {marks && ` · ${marks}`}
            </span>
          ) : (
            marks && <span className="folder-sub">{marks}</span>
          )}
        </button>
        <span className="row-value">
          <Tip label={tr("锁定位置")}>
            <button type="button" className="icon-btn sm" aria-pressed={locked} onClick={() => setLocked(!locked)}>
              <Icon of={Lock} size={18} />
            </button>
          </Tip>
          <Tip label={tr("点击穿透")}>
            <button type="button" className="icon-btn sm" aria-pressed={through} onClick={() => setThrough(!through)}>
              <Icon of={MousePointer2Off} size={18} />
            </button>
          </Tip>
          <Tip label={tr("移除小组件")}>
            <button type="button" className="icon-btn sm" onClick={remove}>
              <Icon of={X} size={18} />
            </button>
          </Tip>
        </span>
      </div>
      {picking &&
        (filtered ? (
          <FilterPanel
            filter={filter}
            set={(to) => setFilter(board.me, "next", to, label)}
            within={path === "/" ? { value: within, set: (to) => setWithin(board.me, label, to) } : undefined}
            head={nameField}
            onClose={() => setPicking(false)}
          />
        ) : (
          <Modal title={tr("小组件")} onClose={() => setPicking(false)}>
            {nameField}
          </Modal>
        ))}
    </div>
  );
}

/** A widget's name, kept as the box is left or the page closes, however it closes; none, its kind's, the
 * `placeholder` (docs/android/widgets.md#小组件的设置). */
function NameField({ name, placeholder, onName }: { name: string | undefined; placeholder: string; onName(to: string | undefined): void }) {
  const [text, setText] = useState(name ?? "");
  const [error, setError] = useState("");
  const kept = useRef(name ?? "");
  const keep = () => {
    const c = checkWidgetName(text);
    if (c.ok && c.value !== kept.current) {
      kept.current = c.value;
      onName(c.value || undefined);
    }
    return c;
  };
  const left = useEffectEvent(() => void keep());
  useEffect(() => () => left(), []);
  return (
    <label className={`field${error ? " error" : ""}`}>
      {tr("名字")}
      <input
        value={text}
        placeholder={placeholder}
        enterKeyHint="done"
        aria-invalid={error ? true : undefined}
        onChange={(e) => (setText(e.target.value), setError(""))}
        onBlur={() => {
          const c = keep();
          if (c.ok) setText(c.value);
          else setError(c.error);
        }}
        onKeyDown={(e) => e.key === "Enter" && !composing(e) && e.currentTarget.blur()}
      />
      {error && (
        <span className="hint error-text" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

/** The look last chosen and its saving, a moment later: kept apart from the page, which may be left and
 * opened again before then. */
let chosen: WidgetLook | null = null;
let saving: number | undefined;

function AndroidWidgets() {
  const { snack } = useFeedback();
  const [look, setLook] = useState(chosen);
  const dark = useMedia("(prefers-color-scheme: dark)");
  const weekStart = useWeekStart();
  useEffect(() => {
    if (!chosen) NextTodo.widgetLook().then(setLook, (e: unknown) => snack(forUser(tr("读取小组件的外观"), e)));
  }, [snack]);
  if (!look) return null;
  // The preview at once, the widgets a moment after the last change: dragging redraws them once.
  const change = (to: Partial<WidgetLook>) => {
    const next = { ...look, ...to };
    chosen = next;
    setLook(next);
    clearTimeout(saving);
    saving = window.setTimeout(
      () =>
        void NextTodo.setWidgetLook(next).catch((e: unknown) => {
          // Opened again, the page shows what the widgets have.
          if (chosen === next) chosen = null;
          snack(forUser(tr("设置小组件的外观"), e));
        }),
      300,
    );
  };
  return (
    <>
      <PlacedWidgets />
      <Preview look={look} dark={dark} size={look.size} head={look} folders={look.folders === "show"} due={look.due} />
      <Colors look={look} change={change} />
      <h2 className="group-title">{tr("标题栏")}</h2>
      <div className="group settings">
        <Switch label={tr("标题")} sub={tr("点按打开 App")} on={look.title} onChange={(title) => change({ title })} />
        <Switch label={tr("刷新按钮")} sub={tr("关闭后仍将定时自动刷新")} on={look.refresh} onChange={(refresh) => change({ refresh })} />
        <Switch label={tr("添加按钮")} sub={tr("“日程”无添加按钮")} on={look.add} onChange={(add) => change({ add })} />
      </div>
      <TextSize value={look.size} onChange={(size) => change({ size })} />
      <Rows folders={look.folders} items={FOLDERS} due={look.due} change={change} />
      <h2 className="group-title">{tr("“一周”的日子")}</h2>
      <div style={{ margin: "0 16px 16px" }}>
        <Seg<WidgetWeek>
          label={tr("“一周”的日子")}
          items={[
            ["today", tr("从今天起 7 天")],
            ["week", weekStart === "sunday" ? tr("本周日到周六") : tr("本周一到周日")],
          ]}
          value={look.week}
          onChange={(week) => change({ week })}
        />
      </div>
    </>
  );
}

/** The panel pages showing what each kind of widget does, for their icons, and but for a card's, their names. */
const PAGE_OF: Record<WidgetKind, (typeof PAGES)[number]> = { next: PAGES[0], agenda: PAGES[1], week: PAGES[2], month: PAGES[3], timeline: PAGES[4], card: PAGES[5] };

const kindName = (kind: WidgetKind) => (kind === "card" ? tr("插件卡片", { context: "widget" }) : PAGE_OF[kind].name);

/** The widgets on the home screen, a row each saying what it lists, tapped to pick that
 * (docs/android/widgets.md#小组件的设置); those of a kind numbered as they were put there. */
function PlacedWidgets() {
  const { board } = useView();
  const { snack } = useFeedback();
  const [widgets, setWidgets] = useState<PlacedWidget[] | null>(null);
  const [picking, setPicking] = useState<PlacedWidget["id"] | null>(null);
  // Asked for by a widget (`?widget=<id>`): a HarmonyOS card widget tapped to pick its card.
  const [location, navigate] = useLocation();
  const [params] = useSearchParams();
  const asked = params.get("widget");
  const groups = useCardGroups();
  // Read again as the app comes back, a widget put on the home screen or taken off meanwhile.
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    NextTodo.widgets().then(
      ({ widgets }) => active && setWidgets(widgets),
      (e: unknown) => snack(forUser(tr("读取桌面上的小组件"), e)),
    );
    const shown = () => document.visibilityState === "visible" && setRound((r) => r + 1);
    document.addEventListener("visibilitychange", shown);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", shown);
    };
  }, [snack, round]);
  if (!widgets) return null;
  const chosen = picking === null ? widgets.find((w) => String(w.id) === asked) : widgets.find((w) => w.id === picking);
  const close = () => {
    setPicking(null);
    if (asked !== null) navigate(location, { replace: true });
  };
  const cardOf = (w: PlacedWidget) => {
    if (!w.card) return tr("未选择");
    const { plugin, name } = w.card;
    const group = groups.find((g) => g.plugin.id === plugin);
    const card = group?.cards.find((c) => c.name === name);
    return group && card ? `${installedName(group.plugin.package!.manifest)} · ${card.title}` : tr("已不在");
  };
  const pickCard = (w: PlacedWidget, c: PluginCard) => {
    setWidgets(widgets.map((x) => (x.id === w.id ? { ...x, card: { plugin: c.plugin, name: c.name } } : x)));
    close();
    setWidgetCard(w.id, c.plugin, c.name).catch((e: unknown) => {
      snack(forUser(tr("设置小组件的卡片"), e));
      setRound((r) => r + 1);
    });
  };
  const rename = (w: PlacedWidget, name: string | undefined) => {
    // As the page closes too, after the widgets were read again maybe.
    setWidgets((all) => all && all.map((x) => (x.id === w.id ? { ...x, name } : x)));
    NextTodo.setWidgetName({ id: w.id, ...(name !== undefined && { name }) }).catch((e: unknown) => {
      snack(forUser(tr("设置小组件的名字"), e));
      setRound((r) => r + 1);
    });
  };
  const showTitles = (w: PlacedWidget, titled: boolean) => {
    setWidgets(widgets.map((x) => (x.id === w.id ? { ...x, titled } : x)));
    NextTodo.setWidgetTitled({ id: w.id, titled }).catch((e: unknown) => {
      snack(forUser(tr("设置小组件是否显示标题"), e));
      setRound((r) => r + 1);
    });
  };
  // Those of a kind numbered as they were put there.
  const kindOf = (w: PlacedWidget) => {
    const kind = widgets.filter((x) => x.kind === w.kind);
    return kind.length > 1 ? `${kindName(w.kind)} ${kind.indexOf(w) + 1}` : kindName(w.kind);
  };
  const nameField = (w: PlacedWidget) => <NameField key={w.id} name={w.name} placeholder={kindOf(w)} onName={(to) => rename(w, to)} />;
  const pick = (w: PlacedWidget, to: Partial<WidgetFilter>) => {
    const filter = { ...widgetFilter(board, w.filter), ...to };
    setWidgets(widgets.map((x) => (x.id === w.id ? { ...x, filter: chosenFilter(filter) } : x)));
    setWidgetFilter(board, w.id, filter).catch((e: unknown) => {
      snack(forUser(tr("设置小组件的筛选"), e));
      setRound((r) => r + 1);
    });
  };
  return (
    <>
      <h2 className="group-title">{tr("桌面上的小组件", { context: "android" })}</h2>
      <div className="group settings">
        {widgets.length ? (
          widgets.map((w) => (
            <button key={w.id} className="row pick" onClick={() => setPicking(w.id)}>
              <div className="row-inner">
                <Icon of={PAGE_OF[w.kind].icon} size={18} />
                <span className="row-name">{w.name ?? kindOf(w)}</span>
                <span className="row-value long">{w.kind === "card" ? cardOf(w) : widgetFilterName(board, widgetFilter(board, w.filter))}</span>
                <Icon of={ChevronRight} size={16} />
              </div>
            </button>
          ))
        ) : (
          <div className="row">
            <div className="row-inner muted">{tr("桌面上暂无 NextTodo 小组件")}</div>
          </div>
        )}
      </div>
      <p className="empty">{app === "harmony" ? tr("在手机桌面长按 NextTodo 图标，从“卡片”中添加。") : tr("在手机桌面长按空白处，从“小组件”中添加 NextTodo。")}</p>
      {chosen?.kind === "card" ? (
        <Modal title={tr("选择卡片")} onClose={close}>
          {nameField(chosen)}
          {groups.length ? (
            groups.map(({ plugin, cards }) => (
              <Fragment key={plugin.id}>
                <h2 className="group-title">{installedName(plugin.package!.manifest)}</h2>
                <div className="group">
                  {cards.map((c) => {
                    const here = chosen.card?.plugin === c.plugin && chosen.card.name === c.name;
                    return (
                      <button key={c.name} className="row" aria-current={here || undefined} onClick={() => pickCard(chosen, c)}>
                        <div className="row-inner">
                          <span className="folder-main">
                            <span>{c.title}</span>
                            <span className="folder-sub">{[c.value, c.text.split("\n")[0]].filter(Boolean).join(" · ")}</span>
                          </span>
                          {here && <Icon of={Check} size={20} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Fragment>
            ))
          ) : (
            <p className="empty">{tr("这台设备上的插件还没有发布卡片")}</p>
          )}
        </Modal>
      ) : (
        chosen && (
          <FilterPanel
            filter={widgetFilter(board, chosen.filter)}
            set={(to) => pick(chosen, to)}
            within={chosen.kind === "next" ? { value: widgetFilter(board, chosen.filter).within, set: (to) => pick(chosen, { within: to }) } : undefined}
            head={
              <>
                {nameField(chosen)}
                {chosen.titled !== undefined && (
                  <div className="group settings filter-titled">
                    <Switch label={tr("显示标题")} sub={tr("关闭后格子里只画小圆点，点某一天列出那天的事项")} on={chosen.titled} onChange={(on) => showTitles(chosen, on)} />
                  </div>
                )}
              </>
            }
            onClose={close}
          />
        )
      )}
    </>
  );
}

/** The background's colour and opacity, and the text's colour. */
function Colors({ look, change }: { look: ColorLook; change(to: Partial<ColorLook>): void }) {
  const colors = (key: "background" | "text", first: [Choice, string]) => {
    const value = look[key];
    const own = parseHex(value);
    return (
      <>
        <div style={{ margin: "0 16px" }}>
          <Seg<Choice>
            label={key === "background" ? tr("背景颜色") : tr("文字颜色")}
            items={[first, ["white", tr("白色")], ["black", tr("黑色")], ["own", tr("自定义")]]}
            value={choice(value)}
            onChange={(c) => change({ [key]: c === "own" ? OWN : c })}
          />
        </div>
        {own && (
          <div className="widget-picker">
            <ColorPicker value={own} onChange={(c) => change({ [key]: c })} />
          </div>
        )}
      </>
    );
  };
  return (
    <>
      <h2 className="group-title">{tr("背景颜色")}</h2>
      {colors("background", ["system", app === "desktop" ? tr("跟随主题") : tr("跟随系统")])}
      {/* HarmonyOS's home screen puts a ground of its own under a card: no wallpaper shows through. */}
      {app !== "harmony" && <div className="group settings">
        <label className="row">
          <div className="row-inner">
            <span className="row-name">{tr("不透明度")}</span>
            <input
              className="range"
              type="range"
              min={0}
              max={100}
              step={5}
              value={look.opacity}
              aria-valuetext={`${look.opacity}%`}
              onChange={(e) => change({ opacity: Number(e.target.value) })}
            />
            <span className="row-value range-value">{look.opacity}%</span>
          </div>
        </label>
      </div>}
      <h2 className="group-title">{tr("文字颜色")}</h2>
      {colors("text", ["auto", tr("自动")])}
    </>
  );
}

/** Whether tasks have a line with their folder, chosen from `items`, and how due dates are written. */
function Rows<F extends WidgetFolders>({
  folders,
  items,
  due,
  change,
}: {
  folders: F;
  items: [F, string][];
  due: WidgetDue;
  change(to: { folders?: F; due?: WidgetDue }): void;
}) {
  const auto = items.some(([f]) => f === "auto");
  return (
    <>
      <h2 className="group-title">{tr("文件夹")}</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<F> label={tr("文件夹")} items={items} value={folders} onChange={(f) => change({ folders: f })} />
      </div>
      <p className="group-note">{auto ? tr("事项下方显示所在的文件夹。自动：小组件高度足够时显示；在“接下来”“一周”中，颜色已能区分文件夹时不显示。") : tr("事项下方显示所在的文件夹。")}</p>
      <h2 className="group-title">{tr("截止时间")}</h2>
      <div style={{ margin: "0 16px" }}>
        <Seg<WidgetDue>
          label={tr("截止时间")}
          items={[
            ["follow", tr("跟随“倒数日”")],
            ["date", tr("日期")],
            ["countdown", tr("剩余天数")],
          ]}
          value={due}
          onChange={(d) => change({ due: d })}
        />
      </div>
      <p className="group-note">{tr("跟随时与 App 一致，按倒数日插件显示。")}</p>
    </>
  );
}

function TextSize({ value, onChange }: { value: WidgetTextSize; onChange(size: WidgetTextSize): void }) {
  return (
    <>
      <h2 className="group-title">{tr("文字大小")}</h2>
      <div style={{ margin: "0 16px 16px" }}>
        <Seg<WidgetTextSize> label={tr("文字大小")} items={SIZES} value={value} onChange={onChange} />
      </div>
    </>
  );
}

/** The “接下来” widget as `look` has it, its first three tasks, over a wallpaper half light and half
 * dark: how the opacity and the text colour come out on either. As the system or the app is light or
 * dark, as the widgets are. */
function Preview({
  look,
  dark,
  size,
  head,
  folders,
  due: written,
  desktop = false,
}: {
  look: ColorLook;
  dark: boolean;
  size: WidgetTextSize;
  head: Pick<WidgetLook, "title" | "refresh" | "add">;
  /** Whether tasks have a second line with their folder. */
  folders: boolean;
  due: WidgetDue;
  /** The desktop's widget: in its colour as the theme's, glass's is its backdrop. */
  desktop?: boolean;
}) {
  const { board } = useView();
  const tasks = readyIn(board, widgetFilter(board)).slice(0, 3);
  const c = widgetColors(look, dark, useNativeLook());
  const taskColor = useTaskColor();
  const counts = useCountdown();
  const countdown = (t: Task) => (written === "follow" ? counts(t) : written === "countdown");
  const now = new Date();
  const headed = head.title || head.refresh || head.add;
  return (
    <div className="widget-stage" aria-label={tr("小组件预览")} role="img">
      <div className="widget-wall">
        <div
          className={`widget-card${desktop && look.background === "system" ? " themed" : ""}`}
          style={{
            paddingTop: headed ? 0 : 10,
            "--w-bg": c.background,
            "--w-opacity": look.opacity / 100,
            color: c.text,
            "--scale": SCALES[size],
            "--w-divider": c.divider,
            "--w-primary": c.primary,
            // HarmonyOS's cards are in the system's font whatever the theme's (docs/harmonyos.md).
            fontFamily: app === "harmony" ? "sans-serif" : undefined,
          }}
        >
          {headed && (
            <div className={`widget-head${head.title ? "" : " low"}`}>
              <b>{head.title && tr("接下来")}</b>
              <span className="widget-buttons" style={{ color: c.secondary }}>
                {head.refresh && <Icon of={RefreshCw} size={18} />}
                {head.add && <Icon of={Plus} size={20} />}
              </span>
            </div>
          )}
          {tasks.length ? (
            tasks.map((t) => {
              // As the widget shows it (docs/design/dates.md#后续的截止).
              const by = board.dueBy().get(t.id);
              const dated = t.due ? { ...t, due: t.due } : by;
              const kind = dated && dueKind(dated.due, now);
              const hex = taskColor(t);
              const meta = (
                <>
                  {dated && (
                    <span className="widget-meta" style={{ color: kind === "overdue" ? c.overdue : kind === "today" ? c.today : c.secondary }}>
                      {t.due ? "" : tr("后续 ")}
                      {upperFirst(dueLabel(dated.due, now, countdown(dated)))}
                    </span>
                  )}
                  {t.due && by && (
                    <span className="widget-meta" style={{ color: c.today, fontWeight: 500 }}>
                      {tr("晚于后续")}
                    </span>
                  )}
                </>
              );
              return (
                <div key={t.id} className="widget-row">
                  <span className="widget-circle" style={hex ? { "--w-primary": roles(hex)[c.tone] } : undefined} />
                  {folders ? (
                    <span className="widget-lines">
                      <span className="widget-title">{t.title}</span>
                      <span className="widget-sub">
                        <span className="widget-place" style={{ color: c.secondary }}>
                          {t.folder_id && board.place(t.folder_id)}
                        </span>
                        {meta}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="widget-title">{t.title}</span>
                      {meta}
                    </>
                  )}
                </div>
              );
            })
          ) : (
            <div className="widget-note" style={{ color: c.secondary }}>
              {tr("暂无可做的事项")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
