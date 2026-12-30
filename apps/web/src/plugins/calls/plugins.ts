// `nt.plugins`: what other plugins let it read.

import type { CardFace } from "../../api/types/CardFace";
import type { Plugin } from "../../api/types/Plugin";
import type { PluginCard as KeptCard } from "../../api/types/PluginCard";
import { tr } from "../../i18n";
import type { Files } from "../../sync/files";
import type { PluginCard } from "../api";
import { pluginsHere } from "../on-device";
import { cardSheet } from "../package";
import { cleanHtml } from "../plugin-html";
import { pausedNow } from "../safety";
import { type Asking, type CallsOf, asked, Refused, text } from "./asking";

/** What a card says, its HTML cleaned. */
const cleaned = <F extends CardFace>(face: F): F => (face.html === undefined ? face : { ...face, html: cleanHtml(face.html) });

/** Plugin `p`'s cards `kept` as `nt.plugins.cards` gives them, by name: their HTML cleaned, with the plugin's style
 * sheet so. */
async function cardsOf(files: Files, p: Plugin, kept: KeptCard[]): Promise<PluginCard[]> {
  const drawn = (c: KeptCard) => [c, ...(c.later ?? [])].some((face) => face.html !== undefined);
  const css = kept.some(drawn) ? await asked(tr("读取插件包"), cardSheet(files, p)) : "";
  return kept
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((c) => ({ ...cleaned(c), ...(c.later && { later: c.later.map(cleaned) }), ...(css && drawn(c) && { css }) }));
}

function checkReads({ plugin, may }: Asking) {
  if (!may("read") || plugin.scope) throw new Refused("forbidden", tr("插件无读取其他插件数据的权限"));
}

/** What plugin `of` keeps for others to read. */
function sharedBy(cx: Asking, of: unknown) {
  checkReads(cx);
  const id = text(of, 200);
  // Not what one removed left behind; one turned off here may well run elsewhere.
  const { plugins, plugin_data } = cx.store.getView().board.snapshot;
  return plugins.some((p) => p.id === id && p.package) ? plugin_data.filter((d) => d.plugin === id && d.key.startsWith("public:")) : [];
}

export const pluginCalls = {
  "plugins.keys": (cx, args) => sharedBy(cx, args[0]).map((d) => d.key),
  "plugins.get": (cx, args) => sharedBy(cx, args[0]).find((d) => d.key === args[1])?.value,
  "plugins.cards": async (cx) => {
    const { files, store } = cx;
    checkReads(cx);
    const { board } = store.getView();
    const each = pluginsHere(board, pausedNow()).map((p) => cardsOf(files, p, board.snapshot.plugin_cards.filter((c) => c.plugin === p.id)));
    return (await Promise.all(each)).flat();
  },
} satisfies CallsOf;
