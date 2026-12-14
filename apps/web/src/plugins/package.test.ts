import { expect, test } from "vitest";
import { ApiError } from "../api/http";
import type { Session } from "../session";
import { readPackage } from "./package";

/** A session offline, its package requests answered by hand, and how to have it reach the server again. */
function offline() {
  const requests: { resolve(b: Blob): void; reject(e: unknown): void }[] = [];
  const watchers = new Set<() => void>();
  const session = {
    connection: "offline",
    files: { blob: () => new Promise<Blob>((resolve, reject) => requests.push({ resolve, reject })) },
    watchConnection: (w: () => void) => (watchers.add(w), () => watchers.delete(w)),
  };
  const online = () => {
    session.connection = "online";
    for (const w of watchers) w();
  };
  return { session: session as unknown as Session, requests, watchers, online };
}

const settled = () => new Promise((r) => setTimeout(r));
const failed = new ApiError(0, "offline", "offline");

test("a package read failing once the server is reached again, started before, is read again for each that waits on it, and once read, no more", async () => {
  const { session, requests, watchers, online } = offline();
  const got: string[] = [];
  readPackage(session, "019a4b2c-0000-7000-8000-000000000091", "sound.wav", () => got.push("sound"));
  online();
  readPackage(session, "019a4b2c-0000-7000-8000-000000000091", "README.md", () => got.push("readme"));
  requests[0].reject(failed);
  await settled();
  expect(requests).toHaveLength(2);
  requests[1].resolve(new Blob([]));
  await settled();
  expect(got.sort()).toEqual(["readme", "sound"]);
  expect(watchers.size).toBe(0);
});

test("a package read given up on is not tried again", async () => {
  const { session, requests, online } = offline();
  const stop = readPackage(session, "019a4b2c-0000-7000-8000-000000000092", "sound.wav", () => {});
  online();
  stop();
  requests[0].reject(failed);
  await settled();
  expect(requests).toHaveLength(1);
});
