// The plugins' pages (docs/ui/plugins.md#页面): on a computer in the sidebar under the calendar, shown in the
// middle column; on a phone a tab before the settings, listing them, or the page when there is one or one is put
// there. Which are shown, in what order and which is the tab are kept on this device (docs/ui/settings.md#页面).

import { Puzzle, Settings } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { Package } from "../api/types/Package";
import type { FolderId } from "../api/types/FolderId";
import type { PluginId } from "../api/types/PluginId";
import { type PluginPageOf, usePluginPages, useRunning } from "../plugins/here";
import { type Levels, PluginBlock, usePackageImage } from "../plugins/host";
import { Modal, Tip } from "../ui/feedback";
import { tr } from "../i18n";
import { Icon } from "../ui/icons";
import { Select, Switch } from "../ui/controls";
import { Fold, FoldTitle } from "../ui/fold";
import { useWide } from "../ui/hooks";
import { keep, useKept } from "../kept";
import { useView } from "../session";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { moved, useRowDrag } from "./drag";
import { PLUGIN_PAGES_URL, pluginPageUrl } from "./nav";
import { PanelSwitches, panelsHere } from "./PluginPanels";
import { installedName, said } from "./plugin-switches";

/** The plugin page `location` asks for: none where it asks for none; `null` where that page isn't here. */
export function usePluginPageAt(location: string): PluginPageOf | null | undefined {
  const pages = usePluginPages();
  const [, plugin, page] = /^\/plugins\/(.+)\/([^/]+)$/.exec(location) ?? [];
  if (!plugin) return undefined;
  return pages.find((p) => p.plugin.id === plugin && p.page.id === page) ?? null;
}

const PREFIX = "nexttodo.pluginPages:";

/** What is kept of the pages on this device for each user, each page by `keyOf`: the order they were put in, of
 * those not here now too, which keep their place; those hidden; the one the phone's tab opens. */
interface Kept {
  order: string[];
  hidden: string[];
  tab: string | null;
}

function useKeptPages(): [Kept, (change: Partial<Kept>) => void] {
  const { board } = useView();
  const key = PREFIX + board.me;
  const read = (kept: string | null): Kept => ({ order: [], hidden: [], tab: null, ...(kept && JSON.parse(kept)) });
  // Onto what is kept as it is changed: another window may have changed something else just before.
  return [read(useKept(key)[0]), (change) => keep(key, JSON.stringify({ ...read(localStorage.getItem(key)), ...change }))];
}

/** How a page is kept, as the panels are. */
const keyOf = ({ plugin, page }: PluginPageOf) => `${plugin.id} ${page.id}`;

/** The plugins' pages here in the order they were put in on this device, those never put in it last. */
function useOrdered(): PluginPageOf[] {
  const [{ order }] = useKeptPages();
  const at = (p: PluginPageOf) => {
    const i = order.indexOf(keyOf(p));
    return i < 0 ? order.length : i;
  };
  return [...usePluginPages()].sort((a, b) => at(a) - at(b));
}

/** The pages the sidebar and the phone's list show: not hidden on this device, in its order. */
export function useShownPages(): PluginPageOf[] {
  const [{ hidden }] = useKeptPages();
  return useOrdered().filter((p) => !hidden.includes(keyOf(p)));
}

/** Where the phone's tab for the plugins' pages goes, and how it looks: the one page shown, or the one put there;
 * else the list. `list`, whether that page has the list to go back to. None without any shown. */
export function usePluginsTab(): { to: string; title: string; icon?: [Package, string]; list: boolean } | null {
  const pages = useShownPages();
  const [{ tab }] = useKeptPages();
  const one = pages.length === 1 ? pages[0] : pages.find((p) => keyOf(p) === tab);
  if (one) return { to: pluginPageUrl(one.plugin.id, one.page.id), title: said(one.page.title), icon: [one.plugin.package!, one.page.icon], list: pages.length > 1 };
  return pages.length ? { to: PLUGIN_PAGES_URL, title: "", list: true } : null;
}

/** An icon in package `k`, as big as NextTodo's own and in the text's color like them (an `img` would draw
 * its `currentColor` black): the puzzle piece till it is read. */
export function PluginIcon({ k, path, size = 20 }: { k: Package; path: string; size?: number }) {
  const url = usePackageImage(k.file, path, "icon");
  return url ? (
    <span className="plugin-icon" style={{ "--size": `${size}px`, "--icon": `url(${url})` }} />
  ) : (
    <Icon of={Puzzle} size={size} />
  );
}

/** What page `of` shows, filling the room under its title, telling of its levels to go back from. */
export function PluginPageBody({ of, onLevels }: { of: PluginPageOf; onLevels(levels: Levels | null): void }) {
  return (
    <div className="plugin-page">
      <PluginBlock key={pluginPageUrl(of.plugin.id, of.page.id)} plugin={of.plugin} at={{ place: "page", id: of.page.id }} onLevels={onLevels} />
    </div>
  );
}

/** Beside page `of`'s title, “设置” opening in a dialog what its plugin has to set: whether its panels show
 * here, and its settings. */
export function PluginSettingsButton({ of }: { of: PluginPageOf }) {
  const [open, setOpen] = useState(false);
  const m = of.plugin.package!.manifest;
  if (!m.settings && !panelsHere(of.plugin).length) return null;
  return (
    <>
      <Tip label={tr("设置")}>
        <button className="icon-btn" onClick={() => setOpen(true)}>
          <Icon of={Settings} />
        </button>
      </Tip>
      {open && (
        <Modal title={installedName(m)} onClose={() => setOpen(false)}>
          <PanelSwitches plugin={of.plugin} />
          {m.settings && <InstalledSettings id={of.plugin.id} />}
        </Modal>
      )}
    </>
  );
}

/** The settings of plugin `id`, which it shows itself, as tall as they are. */
export function InstalledSettings({ id }: { id: PluginId }) {
  const plugin = useRunning().find((p) => p.id === id);
  return plugin && <PluginBlock plugin={plugin} at={{ place: "settings" }} fit />;
}

/** Folder `folder` as view `of` shows it, filling the room under its title, telling of its levels to go back from. */
export function PluginViewBody({ of, folder, onLevels }: { of: PluginPageOf; folder: FolderId; onLevels?(levels: Levels | null): void }) {
  return (
    <div className="plugin-page">
      <PluginBlock key={`${of.plugin.id} ${of.page.id}`} plugin={of.plugin} at={{ place: "view", id: of.page.id }} on={{ folder }} onLevels={onLevels} />
    </div>
  );
}

/** What each of `levels` is called, `top` the page under them all, the latest last: one without a title goes by the
 * one under it. */
export function levelNames(top: string, levels: Levels | null): string[] {
  const names = [top];
  for (const title of levels?.titles ?? []) names.push(title ?? names.at(-1)!);
  return names;
}

/** Over a page's title, the way back down its `levels`, called `names`: each but the latest, going back to it. */
export function LevelCrumbs({ names, levels }: { names: string[]; levels: Levels }) {
  return names.slice(0, -1).map((name, i) => (
    <Fragment key={i}>
      {i > 0 && " / "}
      <button type="button" className="crumb" onClick={() => levels.back(names.length - 1 - i)}>
        {name}
      </button>
    </Fragment>
  ));
}

/** Page `of`'s title, and its plugin's name when that is another. */
const named = ({ plugin, page }: PluginPageOf) => {
  const [title, name] = [said(page.title), installedName(plugin.package!.manifest)];
  return { title, name: name === title ? undefined : name };
};

/** The plugins' pages shown, a row each: its icon and title, its plugin's name under it when that is another. */
export function PluginPageList() {
  const pages = useShownPages();
  const [, navigate] = useLocation();
  return (
    <div className="group">
      {pages.map((of) => {
        const { title, name } = named(of);
        return (
          <button key={keyOf(of)} className="row" onClick={() => navigate(pluginPageUrl(of.plugin.id, of.page.id))}>
            <div className="row-inner">
              <PluginIcon k={of.plugin.package!} path={of.page.icon} />
              <span className="folder-main">
                <span>{title}</span>
                {name && <span className="folder-sub">{name}</span>}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/** “页面” in the plugins' settings: whether each page is shown and in what order, and on a phone which is the tab. */
export function PageSettings() {
  const { board } = useView();
  const pages = useOrdered();
  const open = !useClosedGroups(board.me).has("plugins-pages");
  if (!pages.length) return null;
  return (
    <>
      <FoldTitle label={tr("页面", { context: "group" })} open={open} folded={tr("{{count}} 个", { count: pages.length, context: "pages" })} onToggle={() => setGroupClosed(board.me, "plugins-pages", open)} />
      <Fold open={open}>
        <PageRows pages={pages} />
        <TabChoice />
        <p className="group-note">{tr("长按拖动可调整顺序。仅对这台设备生效")}</p>
      </Fold>
    </>
  );
}

function PageRows({ pages }: { pages: PluginPageOf[] }) {
  const [{ order, hidden }, keep] = useKeptPages();
  const list = useRef<HTMLDivElement>(null);
  // Those here now in their new order, in the places they had among all kept: one whose plugin is off meanwhile
  // keeps its own.
  const arrange = (now: string[]) => {
    const all = [...order, ...now.filter((k) => !order.includes(k))];
    const here = new Set(now);
    let next = 0;
    keep({ order: all.map((k) => (here.has(k) ? now[next++] : k)) });
  };
  useRowDrag(list, ".row", {
    places: (from) => pages.map((_, at) => ({ at, rows: () => moved(pages.length, from, at) })),
    drop: (from, to) => arrange(moved(pages.length, from, to).map((i) => keyOf(pages[i]))),
    canInto: () => false,
    into() {},
  });
  const show = (key: string, on: boolean) => keep({ hidden: on ? hidden.filter((k) => k !== key) : [...hidden, key] });
  return (
    <div className="group settings reorderable" ref={list}>
      {pages.map((of) => {
        const { title, name } = named(of);
        const key = keyOf(of);
        return (
          <Switch key={key} icon={<PluginIcon k={of.plugin.package!} path={of.page.icon} />} label={title} sub={name} on={!hidden.includes(key)} onChange={(on) => show(key, on)} />
        );
      })}
    </div>
  );
}

/** On a phone, which of the pages shown the tab opens, or the list. */
function TabChoice() {
  const pages = useShownPages();
  const [{ tab }, keep] = useKeptPages();
  const wide = useWide();
  if (wide || pages.length < 2) return null;
  // Its plugin's name after a title another page has too.
  const label = (p: PluginPageOf) => {
    const { title, name } = named(p);
    return name && pages.some((o) => o !== p && named(o).title === title) ? `${title} · ${name}` : title;
  };
  return (
    <div className="group settings">
      <Select
        look="row"
        label={tr("底部栏")}
        items={[["list", tr("插件列表")], ...pages.map((p): [string, string] => [keyOf(p), label(p)])]}
        value={pages.some((p) => keyOf(p) === tab) ? tab! : "list"}
        onChange={(v) => keep({ tab: v === "list" ? null : v })}
      />
    </div>
  );
}
