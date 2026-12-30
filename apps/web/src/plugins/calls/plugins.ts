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

/** The cards `wanted` of the plugins on this device. */
async function cardsHere({ files, store }: Asking, wanted: (c: KeptCard) => boolean = () => true): Promise<PluginCard[]> {
  const { board } = store.getView();
  const kept = board.snapshot.plugin_cards.filter(wanted);
  const each = pluginsHere(board, pausedNow()).map((p) => cardsOf(files, p, kept.filter((c) => c.plugin === p.id)));
  return (await Promise.all(each)).flat();
}

function checkReads({ plugin, may }: Asking) {
  if (!may("read")) throw new Refused("forbidden", tr("插件无读取其他插件数据的权限"));
  if (plugin.scope) throw new Refused("forbidden", tr("插件的“可读写”设为“指定文件夹”时，无法读取其他插件的数据"));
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
    checkReads(cx);
    return cardsHere(cx);
  },
  // Its own are its own to show, whatever the user lets it read.
  "plugins.card": async (cx, args) => {
    const [of, name] = [text(args[0], 200), text(args[1], 32)];
    if (of !== cx.plugin.id) checkReads(cx);
    return (await cardsHere(cx, (c) => c.plugin === of && c.name === name)).at(0);
  },
} satisfies CallsOf;
