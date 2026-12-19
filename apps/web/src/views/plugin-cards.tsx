// The cards of the plugins on this device as the menu bar panel and the desktop widgets show them, by plugin
// (docs/desktop.md#菜单栏小窗): drawn as <nt-plugin-card> draws one in a plugin's page (docs/ui/plugins.md#卡片).

import { useLayoutEffect, useRef } from "react";
import type { PluginCard } from "../api/types/PluginCard";
import { openMain } from "../desktop";
import { usePluginsHere } from "../plugins/here";
import { baseSheet, cleanContent } from "../plugins/plugin-html";
import { useView } from "../session";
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

export function PluginCardsBody() {
  const { board } = useView();
  const groups = useCardGroups();
  if (!groups.length) return <p className="empty">{tr("暂无插件卡片")}</p>;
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

/** Card `card`: its HTML, if any, in a shadow root of its own with its plugin's `cards.css`, nothing till that is read;
 * read out as its title, value and text. */
function CardView({ card, onOpen }: { card: PluginCard; onOpen(): void }) {
  const { file, manifest } = usePluginsHere().find((p) => p.id === card.plugin)!.package!;
  const css = card.html ? manifest.cards?.css : undefined;
  const sheet = usePackageSheet(file, css);
  const own = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!card.html) return;
    const root = own.current!.shadowRoot ?? own.current!.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = sheet ? [baseSheet(), sheet] : [baseSheet()];
    root.replaceChildren(...(css && !sheet ? [] : [cleanContent(card.html)]));
  }, [card.html, css, sheet]);
  return (
    <div className="group">
      <button type="button" className="plugin-card" aria-label={[card.title, card.value, card.text].filter(Boolean).join(tr("，"))} onClick={onOpen}>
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
      </button>
    </div>
  );
}
