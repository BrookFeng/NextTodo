import { beforeEach, expect, test, vi } from "vitest";
import { latestFile, latestVersion, mirrors } from "./releases";

/** Whether the page is a phone app's, which can ask where no other origin is allowed. */
let phoneApp = true;
vi.mock("./api/http", () => ({
  get phoneApp() {
    return phoneApp;
  },
}));

const GITHUB_LATEST = "https://api.github.com/repos/JunieXD/NextTodo/releases/latest";
const ATOMGIT_LATEST = "https://api.atomgit.com/api/v5/repos/JunieXD/NextTodo/releases/latest";
const ATOMGIT_REFS = "https://atomgit.com/JunieXD/NextTodo.git/info/refs?service=git-upload-pack";
const GITHUB_FILE = "https://github.com/JunieXD/NextTodo/releases/latest/download/android.json";
const ATOMGIT_FILE = "https://atomgit.com/JunieXD/NextTodo/releases/download/v1.10.2001/android.json";

/** What AtomGit gives git, its tags in the order of their letters. */
const REFS = `001e# service=git-upload-pack
0000014f680b8259 HEAD\0multi_ack thin-pack
003d680b8259 refs/heads/main
0041025fc263 refs/tags/v1.10.2001
004118664901 refs/tags/v1.2.1154
0041680b8259 refs/tags/v1.9.1990
0000`;

/** What each address answers, text or JSON; `never` for one that never does. Others are out of reach. */
const answers = new Map<string, unknown>();
const asked: string[] = [];
vi.stubGlobal("fetch", (url: string) => {
  asked.push(url);
  const answer = answers.get(url);
  if (answer === "never") return new Promise(() => {});
  if (typeof answer === "string") return Promise.resolve(new Response(answer));
  return answer ? Promise.resolve(Response.json(answer)) : Promise.reject(new TypeError("Failed to fetch"));
});

beforeEach(() => {
  answers.clear();
  asked.length = 0;
  localStorage.clear();
  phoneApp = true;
});

test("GitHub out of reach, the latest release comes from AtomGit, by its newest tag, which is asked first from then on", async () => {
  answers.set(ATOMGIT_REFS, REFS);
  answers.set(ATOMGIT_FILE, { versionName: "1.10.2001" });
  expect(await latestFile("android.json")).toEqual({ versionName: "1.10.2001" });
  expect(asked).toEqual([GITHUB_FILE, ATOMGIT_REFS, ATOMGIT_FILE]);
  expect(mirrors()).toEqual(["atomgit", "github"]);

  // AtomGit gone, GitHub back: GitHub again, and first after.
  answers.clear();
  answers.set(GITHUB_FILE, { versionName: "1.10.2002" });
  asked.length = 0;
  expect(await latestFile("android.json")).toEqual({ versionName: "1.10.2002" });
  expect(asked).toEqual([ATOMGIT_REFS, GITHUB_FILE]);
  expect(mirrors()).toEqual(["github", "atomgit"]);
});

test("a place that takes over 10 s gives way to the other", async () => {
  vi.useFakeTimers();
  answers.set(GITHUB_LATEST, "never");
  answers.set(ATOMGIT_REFS, REFS);
  const version = latestVersion();
  await vi.advanceTimersByTimeAsync(9_999);
  expect(asked).toEqual([GITHUB_LATEST]);
  await vi.advanceTimersByTimeAsync(1);
  expect(await version).toBe("1.10.2001");
  vi.useRealTimers();
});

test("a web page asks AtomGit's API, which allows it", async () => {
  phoneApp = false;
  answers.set(ATOMGIT_LATEST, { tag_name: "v1.10.2001" });
  expect(await latestVersion()).toBe("1.10.2001");
  expect(asked).toEqual([GITHUB_LATEST, ATOMGIT_LATEST]);
});

test("neither reached, it fails as out of reach, and GitHub stays first", async () => {
  await expect(latestVersion()).rejects.toMatchObject({ code: "offline" });
  expect(asked).toEqual([GITHUB_LATEST, ATOMGIT_REFS]);
  expect(mirrors()).toEqual(["github", "atomgit"]);
});
