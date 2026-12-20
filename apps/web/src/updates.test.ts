import { expect, test, vi } from "vitest";
import { newer } from "./updates";

test("versions compare by their numbers", () => {
  expect(newer("0.1.150", "0.1.145")).toBe(true);
  expect(newer("0.1.145", "0.1.145")).toBe(false);
  expect(newer("0.1.99", "0.1.100")).toBe(false);
  expect(newer("0.2.0", "0.1.999")).toBe(true);
});

// iOS, signed in to a server: the version SideStore can install, from the server's release once it passes it on
// (docs/design/updates.md#经服务器取-release-的文件), before that from the latest release.
test.each([
  ["1.1.1127", "https://todo.example.com/app/github/sidestore.json"],
  ["1.1.1126", "https://github.com/JunieXD/NextTodo/releases/latest/download/sidestore.json"],
  [null, "https://github.com/JunieXD/NextTodo/releases/latest/download/sidestore.json"],
])("iOS with a server of %s looks at %s", async (server, url) => {
  vi.resetModules();
  vi.doMock("./api/http", async (real) => ({ ...(await real<typeof import("./api/http")>()), app: "ios", phoneApp: true, serverUrl: () => "https://todo.example.com" }));
  vi.doMock("./native", () => ({ NextTodo: { appInfo: async () => ({ version: "1.1.1100", native: 1100 }) } }));
  const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ apps: [{ versions: [{ version: "1.1.1127", buildVersion: "1127" }] }] }));
  const updates = await import("./updates");
  await updates.check({ local: false, server, now: true });
  expect(fetched.mock.calls.map(([u]) => u)).toEqual([url]);
  fetched.mockRestore();
  vi.doUnmock("./api/http");
  vi.doUnmock("./native");
});
