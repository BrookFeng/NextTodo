// Has the home screen of a phone, or a computer's desktop, put up a widget with a plugin's card, as its plugin asks as the user taps for it
// (docs/design/plugins/runtime.md#卡片).

import { app } from "../api/http";
import type { PluginCard } from "../api/types/PluginCard";
import { desktopWidget } from "../desktop";
import { tr } from "../i18n";
import type { WidgetKind } from "../mobile";
import { setWidgetCard } from "../mobile/widgets";
import { NextTodo } from "../native";
import type { useFeedback } from "../ui/feedback";
import { CARDS_PAGE, cardKey } from "./plugin-cards";

type Confirm = ReturnType<typeof useFeedback>["confirm"];

/** Has the phone's home screen put up a widget of `kind`; whether it answered: where it doesn't, the user is told what lets it. */
export async function addWidget(kind: WidgetKind, confirm: Confirm): Promise<boolean> {
  const { answered } = await NextTodo.addWidget({ kind });
  if (answered) return true;
  const body = tr("请在系统设置中允许 NextTodo 的“桌面快捷方式”权限，然后重试。没有这项权限的手机，请在桌面长按空白处或双指捏合，从“小组件”中添加。");
  if (await confirm({ title: tr("手机桌面没有响应"), body, ok: tr("前往设置") })) await NextTodo.openAppSettings();
  return false;
}

/** How long the home screen may take to have the one it was let put up, and how often it is looked for. */
const PUT_MS = 3000;
const LOOK_MS = 200;

/** Whether `card`, plugin `name`'s, was put there. A computer has nothing to ask the user with: the app does. */
export async function pinCard(card: PluginCard, name: string, confirm: Confirm): Promise<boolean> {
  if (app === "desktop") {
    if (!(await confirm({ title: tr("添加桌面小组件？"), body: tr("“{{name}}”请求将卡片“{{title}}”添加到桌面。", { name, title: card.title }), ok: tr("添加") }))) return false;
    await desktopWidget.add(`${CARDS_PAGE}?${new URLSearchParams({ card: cardKey(card) })}`);
    return true;
  }
  const had = new Set((await NextTodo.widgets()).widgets.map((w) => w.id));
  if (!(await addWidget("card", confirm))) return false;
  for (const until = Date.now() + PUT_MS; Date.now() < until; await new Promise((r) => setTimeout(r, LOOK_MS))) {
    const put = (await NextTodo.widgets()).widgets.find((w) => w.kind === "card" && !had.has(w.id));
    if (!put) continue;
    await setWidgetCard(put.id, card.plugin, card.name);
    return true;
  }
  return false;
}
