// The latest release, for what takes its updates from it rather than from a server (docs/design/updates.md#下载源):
// from GitHub, or from its mirror on AtomGit when GitHub is slow or out of reach. The place that last
// answered is asked first.

import { phoneApp } from "./api/http";
import { CapacitorHttp, uncapped } from "./capacitor";
import { tr } from "./i18n";

/** A release's files on GitHub, as the manifests name them. */
export const GITHUB = "https://github.com/JunieXD/NextTodo/releases";
/** The same files on AtomGit, under the same paths. */
const ATOMGIT = "https://atomgit.com/JunieXD/NextTodo/releases";
/** The latest release, from APIs that allow any origin. AtomGit's counts the requests of everyone without an
 * account against one limit, which is often used up. */
const LATEST = { github: "https://api.github.com/repos/JunieXD/NextTodo/releases/latest", atomgit: "https://api.atomgit.com/api/v5/repos/JunieXD/NextTodo/releases/latest" };

/** AtomGit's branches and tags, as git reads them: outside that limit, but for no other origin. It has no
 * address for the latest release's files, and answers a page where there is no file. */
const ATOMGIT_REFS = "https://atomgit.com/JunieXD/NextTodo.git/info/refs?service=git-upload-pack";

export type Mirror = keyof typeof LATEST;

/** Why updates could not be had, as the apps say (`Failure` in apps/desktop/src-tauri/src/updates.rs,
 * `kind` in apps/android): the place they come from out of reach, nothing to be had there for now, or
 * a version downloaded that would not install. */
export type Failure = "offline" | "unavailable" | "install";

/** A failure of the page's own, with what went wrong for the console. */
export class Failed extends Error {
  constructor(
    readonly code: Failure,
    message: string,
  ) {
    super(message);
  }
}

/** The text at `url`, where updates are looked for. The phone apps ask by native HTTP, as neither the releases'
 * files nor a server's allow another origin: Capacitor takes their `fetch` over, on HarmonyOS nothing does. */
export async function read(url: string): Promise<string> {
  const asked = uncapped ? CapacitorHttp.request({ url, method: "GET" }).then(({ status, data }) => new Response(data, { status })) : fetch(url);
  const res = await asked.catch((e) => Promise.reject(new Failed("offline", tr("{{url}}：{{e}}", { url, e }))));
  if (!res.ok) throw new Failed("unavailable", tr("{{url}}：{{status}}", { url, status: res.status }));
  return res.text();
}

const KEPT = "nexttodo.releasesFrom";

/** Where to ask, the place that answered last first. */
export const mirrors = (): Mirror[] => (localStorage.getItem(KEPT) === "atomgit" ? ["atomgit", "github"] : ["github", "atomgit"]);

/** Notes that `m` answered, to ask it first next time. */
export const keep = (m: Mirror) => localStorage.setItem(KEPT, m);

/** `url`, a file of a release on GitHub, on `m`. */
export const on = (url: string, m: Mirror) => (m === "atomgit" ? url.replace(GITHUB, ATOMGIT) : url);

/** How long a place may take to answer before the other is asked. */
const PATIENCE_MS = 10_000;

/** The first answer of `ask` from either place, each given `PATIENCE_MS`; the other's failure when
 * neither answers. */
async function first<T>(ask: (m: Mirror) => Promise<T>): Promise<T> {
  const [m, other] = mirrors();
  try {
    return await answered(m, ask);
  } catch (e) {
    console.warn(`the latest release not had from ${m}`, e);
    return answered(other, ask);
  }
}

async function answered<T>(m: Mirror, ask: (m: Mirror) => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A promise rather than a signal: the apps' `fetch` (CapacitorHttp) does not take one.
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Failed("offline", `${m} took over ${PATIENCE_MS} ms`)), PATIENCE_MS)));
  try {
    const value = await Promise.race([ask(m), late]);
    keep(m);
    return value;
  } finally {
    clearTimeout(timer);
  }
}

/** The latest release's tag on `m`: `v0.1.212`. */
async function tag(m: Mirror): Promise<string> {
  if (m === "github" || !phoneApp) return (JSON.parse(await read(LATEST[m])) as { tag_name: string }).tag_name;
  // One a line: `<commit> refs/tags/v0.1.212`.
  const tags = [...(await read(ATOMGIT_REFS)).matchAll(/ refs\/tags\/(v\d+\.\d+\.\d+)$/gm)].map(([, name]) => name);
  const newest = tags.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
  if (!newest) throw new Failed("unavailable", `${ATOMGIT_REFS} has no release`);
  return newest;
}

/** The latest release's version: `0.1.212`. */
export const latestVersion = () => first(async (m) => (await tag(m)).replace(/^v/, ""));

/** The JSON file `name` of the latest release: GitHub's address for it takes one there, AtomGit's is under
 * the latest release's tag. */
export const latestFile = <T>(name: string) =>
  first(async (m): Promise<T> => JSON.parse(await read(m === "github" ? `${GITHUB}/latest/download/${name}` : `${ATOMGIT}/download/${await tag(m)}/${name}`)));
