import { expect, test } from "vitest";
import { blockedPort } from "./ports";

test("a server's port no browser connects to is told apart from its address", () => {
  expect(["http://192.168.1.5:6666", "https://todo.example.com:6000/", "http://[fe80::1]:10080"].map(blockedPort)).toEqual([6666, 6000, 10080]);
  expect(["https://todo.example.com", "http://192.168.1.5:7878", "http://[2408:8207::6666]", "https://example.com/6666"].map(blockedPort)).toEqual([undefined, undefined, undefined, undefined]);
});
