// The sync connection the desktop app carries, whose messages may come late (docs/local.md#页面直连).

import { beforeEach, expect, test, vi } from "vitest";

/** What the app hears of a page, by command. */
const asked = vi.hoisted(() => [] as { command: string; args: { id: number; said?: { hear(text: string | null): void } } }[]);
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor(readonly hear: (text: string | null) => void) {}
  },
}));
vi.mock("../native", () => ({
  invoke: async (command: string, args: (typeof asked)[number]["args"]) => void asked.push({ command, args }),
}));
const { AppSocket } = await import("./app-socket");

beforeEach(() => void asked.splice(0));

test("once closed, it hears nothing more but that it has closed", async () => {
  const ws = new AppSocket();
  const heard: string[] = [];
  ws.onmessage = (e) => heard.push(e.data);
  ws.onclose = () => heard.push("closed");
  await new Promise<void>((opened) => (ws.onopen = opened));
  const { said } = asked[0].args;
  said!.hear("before");
  ws.close();
  // On its way as the page closed it: the next connection may have had more already.
  said!.hear("late");
  said!.hear(null);
  await vi.waitFor(() => expect(asked.map((a) => a.command)).toEqual(["open_sync", "close_sync"]));
  expect(heard).toEqual(["before", "closed"]);
});
