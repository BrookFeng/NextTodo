// What the native widgets are handed, as they are to stay with a server out of reach.

import { expect, test, vi } from "vitest";
import type { FileId } from "../api/types/FileId";
import type { Plugin } from "../api/types/Plugin";
import { Board } from "../domain/board";
import { emptySnapshot } from "../domain/data";
import { type NativeLook, nativeRoles } from "../domain/widget-look";
import type { NextTodoPlugin } from "../mobile";
import type { Session } from "../signed-in";

const PLUGIN = "file/focus";
const FILE: FileId = "019a4b2c-0000-7000-8000-000000000095";

const handed: Parameters<NextTodoPlugin["updateWidgets"]>[0][] = [];
vi.mock("../native", () => ({
  NextTodo: {
    widgets: async () => ({ widgets: [{ id: 1, kind: "next" }, { id: 2, kind: "card", card: { plugin: PLUGIN, name: "today" } }] }),
    updateWidgets: async (o: (typeof handed)[number]) => void handed.push(o),
    updateDays: async () => {},
    updateColors: async () => {},
    updateCountdown: async () => {},
  },
}));
/** Has the package asked for arrive: it turns out to have no style sheet. */
let arrive: () => void = () => {};
vi.mock(import("../plugins/package"), async (original) => ({
  ...(await original()),
  readPackage: (_session, _file, _path, got) => {
    arrive = () => got(undefined);
    return () => {};
  },
}));

const { paintWith, widgetFeed } = await import("./widgets");
const { begin } = await import("./session");

test("the widgets get their lists while a plugin's package is on its way, and what its cards are drawn with once it has come, once", async () => {
  const colors = Object.fromEntries(Object.keys(nativeRoles(false)).map((role) => [role, "#336699"])) as unknown as NativeLook["light"];
  paintWith(() => ({ light: colors, dark: colors, serif: false }), () => new Map(), () => ({ light: {}, dark: {} }), () => {});
  const manifest = { name: { zh: "专注", en: "Focus" }, api: "1.6", cards: { css: "cards.css" } };
  const plugin = { id: PLUGIN, on: "all", package: { manifest, file: FILE, installed_at: 0 } } as unknown as Plugin;
  const card = { plugin: PLUGIN, name: "today", title: "今天", text: "90 分钟" };
  const board = new Board({ ...emptySnapshot(), plugins: [plugin], plugin_cards: [{ ...card, html: "<b>90</b>" }] }, { today: "2026-11-20" }, "019a4b2c-0000-7000-8000-0000000000ee");
  const changed = vi.fn();
  begin({ changed, now() {} });
  const feed = widgetFeed({} as Session);
  const sheet = (o: (typeof handed)[number]) => o.cardLook && (JSON.parse(o.cardLook) as { sheets: Record<FileId, string | null> }).sheets[FILE];

  await feed(board, 5);
  expect(JSON.parse(handed[0].lists)).toMatchObject([{ tasks: [] }]);
  expect(JSON.parse(handed[0].cards)).toEqual([{ ...card, html: "<b>90</b>", package: FILE }]);
  expect(sheet(handed[0])).toBeNull();
  arrive();
  expect(changed).toHaveBeenCalledOnce();
  await feed(board, 5);
  expect(sheet(handed[1])).toBe("");
  await feed(board, 5);
  expect(sheet(handed[2])).toBeUndefined();
});
