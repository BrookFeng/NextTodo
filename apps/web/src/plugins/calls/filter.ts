// `nt.filter`.

import { tr } from "../../i18n";
import { filterOf, keptFilter, savedFilter, setFilter } from "../../next-filter";
import { readFilter } from "../ops";
import { type Asking, type CallsOf, Refused } from "./asking";

/** The page a call names, for a plugin that may read its filter. */
function pageOf({ plugin, may }: Asking, page: unknown): "next" | "calendar" {
  if (!may("read") || plugin.scope) throw new Refused("forbidden", tr("插件无读写筛选的权限"));
  if (page !== "next" && page !== "calendar") throw new Refused("invalid", tr("页面应为 next 或 calendar"));
  return page;
}

export const filterCalls = {
  "filter.get": (cx, args) => keptFilter(filterOf(cx.store.getView().board, pageOf(cx, args[0]))),
  "filter.set": async (cx, args) => {
    const page = pageOf(cx, args[0]);
    const read = await readFilter(args[1]);
    if (!read.ok) throw new Refused("invalid", read.message);
    if (!cx.live()) return;
    setFilter(cx.user.id, page, { badges: undefined, except_badges: undefined, ...savedFilter(cx.store.getView().board, read.value) });
  },
} satisfies CallsOf;
