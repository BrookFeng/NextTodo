// The cards of the plugins on this device as the menu bar panel and the desktop widgets show them, by plugin
// (docs/desktop.md#菜单栏小窗): drawn as <nt-plugin-card> draws one in a plugin's page (docs/ui/plugins.md#卡片).

import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { PluginCard } from "../api/types/PluginCard";
import { openMain, widgetCardsKey, widgetLabel } from "../desktop";
import { useKept } from "../kept";
import { usePluginsHere } from "../plugins/here";
import { baseSheet, cleanContent } from "../plugins/plugin-html";
import { tell } from "../plugins/told";
import { useSession, useView } from "../session";
import { CheckRow } from "../ui/controls";
import { Modal, Tip } from "../ui/feedback";
import { Icon, ListFilter } from "../ui/icons";
import { usePackageSheet } from "./badges";
import { pluginStart } from "./nav";
import { installedName } from "./plugin-switches";
import { tr } from "../i18n";

/** The cards of the plugins on this device, by plugin, in the order they were installed, each's by name. */
export function useCardGroups() {
  const { board } = useView();
  return usePluginsHere().flatMap((p) => {
    const cards = board.snapshot.plugin_cards.filter((c) => c.plugin === p.id).sort((a, b) => (a.name < b.name ? -1 : 1));
    return cards.length ? [{ plugin: p, cards }] : [];
  });
}

export const NO_CARDS = tr("这台设备上的插件还没有发布卡片。可在“设置 → 插件”中添加习惯打卡、番茄钟这类插件。");

const cardKey = (c: PluginCard) => `${c.plugin} ${c.name}`;

/** The cards the desktop widget `label`, or the panel, leaves out, each by its key: a plugin's new one shows. */
function useLeftOut(label = widgetLabel): [string[], (keys: string[]) => void] {
  const [kept, keep] = useKept(label === null ? "nexttodo.panelCards" : widgetCardsKey(label));
  return [kept ? JSON.parse(kept) : [], (keys) => keep(JSON.stringify(keys))];
}

/** A card's title and, small, its value and the first line of its text, in a list to choose from. */
export function CardName({ card }: { card: PluginCard }) {
  return (
    <span className="folder-main">
      <span>{card.title}</span>
      <span className="folder-sub">{[card.value, card.text.split("\n")[0]].filter(Boolean).join(" · ")}</span>
    </span>
  );
}

/** Which cards the desktop widget `label`, or the panel, shows, ticked by plugin; `head` over them. */
export function CardPicks({ label, head, onClose }: { label?: string; head?: ReactNode; onClose(): void }) {
  const groups = useCardGroups();
  const [out, setOut] = useLeftOut(label);
  const turn = (key: string) => setOut(out.includes(key) ? out.filter((k) => k !== key) : [...out, key]);
  return (
    <Modal title={tr("显示的卡片")} onClose={onClose}>
      {head}
      {groups.map(({ plugin, cards }) => (
        <Fragment key={plugin.id}>
          <h2 className="group-title">{installedName(plugin.package!.manifest)}</h2>
          <div className="group">
            {cards.map((c) => (
              <CheckRow key={c.name} name={c.title} ticked={!out.includes(cardKey(c))} onTick={() => turn(cardKey(c))}>
                <CardName card={c} />
              </CheckRow>
            ))}
          </div>
        </Fragment>
      ))}
      {groups.length === 0 && <p className="empty">{NO_CARDS}</p>}
    </Modal>
  );
}

/** The button for it in the head of the panel or of a desktop widget. */
export function CardPicksButton() {
  const groups = useCardGroups();
  const [out] = useLeftOut();
  const [open, setOpen] = useState(false);
  const some = groups.some(({ cards }) => cards.some((c) => out.includes(cardKey(c))));
  return (
    <>
      <Tip label={tr("显示的卡片")}>
        <button className={`icon-btn${some ? " filtering" : ""}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Icon of={ListFilter} size={some ? 18 : undefined} />
        </button>
      </Tip>
      {open && <CardPicks onClose={() => setOpen(false)} />}
    </>
  );
}

export function PluginCardsBody() {
  const { board } = useView();
  const all = useCardGroups();
  const [out] = useLeftOut();
  const [picking, setPicking] = useState(false);
  const groups = all.flatMap(({ plugin, cards }) => {
    const shown = cards.filter((c) => !out.includes(cardKey(c)));
    return shown.length ? [{ plugin, cards: shown }] : [];
  });
  if (!all.length) return <p className="empty">{NO_CARDS}</p>;
  if (!groups.length)
    return (
      <div className="empty">
        {tr("未选择卡片")}
        <br />
        <button className="text-btn" onClick={() => setPicking(true)}>
          {tr("选择要显示的卡片")}
        </button>
        {picking && <CardPicks onClose={() => setPicking(false)} />}
      </div>
    );
  return groups.map(({ plugin, cards }) => (
    <section key={plugin.id}>
      <h2 className="group-title">{installedName(plugin.package!.manifest)}</h2>
      <div className="plugin-cards">
        {cards.map((c) => (
          <CardView key={c.name} card={c} onOpen={() => void openMain(pluginStart(board, plugin.id))} />
        ))}
      </div>
    </section>
  ));
}

let buttons: CSSStyleSheet | undefined;
/** What a card's HTML has of its own buttons, which alone in it take the pointer: the rest leaves it to the card's. */
function buttonSheet(): CSSStyleSheet {
  if (!buttons) {
    buttons = new CSSStyleSheet();
    buttons.replaceSync("[data-action] { pointer-events: auto; cursor: pointer; } [data-action]:active { opacity: .6; }");
  }
  return buttons;
}

/** Card `card`: its HTML, if any, in a shadow root of its own with its plugin's `cards.css`, nothing till that is read;
 * read out as its title, value and text. Clicked, it opens its plugin, but on a button of its own, which the plugin's
 * background hears of. */
function CardView({ card, onOpen }: { card: PluginCard; onOpen(): void }) {
  const session = useSession();
  const { file, manifest } = usePluginsHere().find((p) => p.id === card.plugin)!.package!;
  const css = card.html ? manifest.cards?.css : undefined;
  const sheet = usePackageSheet(file, css);
  const own = useRef<HTMLDivElement>(null);
  const background = !!manifest.background;
  useLayoutEffect(() => {
    if (!card.html) return;
    const root = own.current!.shadowRoot ?? own.current!.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [baseSheet(), ...(background ? [buttonSheet()] : []), ...(sheet ? [sheet] : [])];
    root.replaceChildren(...(css && !sheet ? [] : [cleanContent(card.html)]));
    // Read out as the card's button is, but for buttons of its own.
    own.current!.setAttribute("aria-hidden", String(!background || !root.querySelector("[data-action]")));
    if (!background) return;
    for (const on of root.querySelectorAll("[data-action]")) {
      on.setAttribute("role", "button");
      on.setAttribute("tabindex", "0");
    }
    const act = (e: Event) => {
      const on = e.target instanceof Element ? e.target.closest("[data-action]") : null;
      if (!on || (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      void tell(session.user.id, card.plugin, { event: "card.action", value: { card: card.name, action: on.getAttribute("data-action")! } });
    };
    root.addEventListener("click", act);
    root.addEventListener("keydown", act);
    return () => {
      root.removeEventListener("click", act);
      root.removeEventListener("keydown", act);
    };
  }, [card.html, css, sheet, background, session, card.plugin, card.name]);
  return (
    <div className="group">
      <div className="plugin-card">
        <button type="button" className="pc-open" aria-label={[card.title, card.value, card.text].filter(Boolean).join(tr("，"))} onClick={onOpen} />
        {card.html ? (
          <div ref={own} className="pc-own" />
        ) : (
          <>
            <div className="pc-title">{card.title}</div>
            {card.value && <div className="pc-value">{card.value}</div>}
            <div className="pc-text">{card.text}</div>
            {card.progress !== undefined && (
              <div className="pc-bar">
                <div style={{ width: `${card.progress * 100}%` }} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
