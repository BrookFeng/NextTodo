// `nt.fetch`: a request a frame can't make itself, or read the answer of, made by the server for it
// (docs/design/plugins/runtime.md#由-nexttodo-代为请求).

import type { PluginId } from "../../api/types/PluginId";
import type { PluginRequest } from "../../api/types/PluginRequest";
import type { PluginResponse } from "../../api/types/PluginResponse";
import { ApiError, fetchForPlugin } from "../../api/http";
import { MAX_FILE_SIZE } from "../../attach";
import { tr } from "../../i18n";
import { forUser } from "../../ui/feedback";
import type { ErrorCode } from "../api";
import { can } from "../can";
import type { Fetched, Fetching } from "../protocol";
import { type CallsOf, address, denied, Refused } from "./asking";

/** The answers sending a request on, and how many times one is sent on, as the Fetch standard has it. */
const MOVED = [301, 302, 303, 307, 308];
const MOST_MOVES = 20;

type Answer = Omit<Fetched, "url" | "redirected">;

/** `r` as it is sent on to `to` by an answer `status`, by the Fetch standard: a POST becomes a GET but where it is to stay
 * one, and what signs in at one site isn't told to another. */
function moved(r: Fetching, status: number, to: URL): Fetching {
  const got = status === 303 ? r.method !== "GET" && r.method !== "HEAD" : status < 303 && r.method === "POST";
  const left = [...(got ? ["content-encoding", "content-language", "content-location", "content-type"] : []), ...(to.origin === new URL(r.url).origin ? [] : ["authorization"])];
  return { ...r, url: to.href, headers: r.headers.filter(([name]) => !left.includes(name)), ...(got && { method: "GET", body: new ArrayBuffer(0) }) };
}

/** Header `value`, a byte a character, in the characters it was written in: `/日历.ics` as it is, where a site doesn't encode it. */
function asWritten(value: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(value, (c) => c.charCodeAt(0)));
  } catch {
    return value;
  }
}

/** What comes of `r`, each request to one address made by `ask`: sent on, the server makes one after another, for each to be
 * to a site the plugin names. */
export async function follow(r: Fetching, ask: (r: Fetching) => Promise<Answer>): Promise<Fetched> {
  for (let moves = 0; ; moves++) {
    const answer = await ask(r);
    const to = MOVED.includes(answer.status) ? answer.headers.find(([name]) => name === "location")?.[1] : undefined;
    if (to === undefined || r.redirect === "manual") return { ...answer, url: r.url, redirected: moves > 0 };
    const url = address(asWritten(to), r.url);
    if (!url || r.redirect === "error" || moves === MOST_MOVES) throw new Refused("failed", tr("{{site}} 将请求转到了别处", { site: new URL(r.url).hostname }));
    r = moved(r, answer.status, url);
  }
}

/** The plugins' requests going at once here, and those in line for one of these to end: the browser keeps six connections to
 * a server, which what NextTodo itself asks for goes by too. */
const LANES = 4;
let going = 0;
const line: (() => void)[] = [];

async function inTurn<T>(f: () => Promise<T>): Promise<T> {
  if (going < LANES) going++;
  else await new Promise<void>((turn) => line.push(turn));
  try {
    return await f();
  } finally {
    const next = line.shift();
    if (next) next();
    else going--;
  }
}

const CODES: Partial<Record<number, ErrorCode>> = { 400: "invalid", 403: "forbidden", 413: "invalid", 429: "too_fast" };

/** Has the server make `r`, one request, for `plugin`: each way, a line of JSON and then the body as it is. */
async function made(plugin: PluginId, { url, method, headers, body }: Fetching, stop: AbortSignal): Promise<Answer> {
  const head: PluginRequest = { plugin, url, method, headers };
  const answer = await fetchForPlugin(new Blob([JSON.stringify(head), "\n", body]), stop).catch((e: unknown) => {
    if (!(e instanceof ApiError)) throw e;
    throw new Refused(CODES[e.status] ?? "failed", forUser(tr("请求网站"), e));
  });
  const bytes = new Uint8Array(await answer.arrayBuffer());
  const end = bytes.indexOf(10);
  const said = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end))) as PluginResponse;
  return { ...said, body: bytes.slice(end + 1).buffer };
}

/** `v`, what a frame asks for: what else is wrong with it, the server says. */
function asking(v: unknown): Fetching {
  const r = v as Partial<Record<keyof Fetching, unknown>> | null;
  if (typeof r?.url !== "string" || !address(r.url) || !Array.isArray(r.headers) || !(r.body instanceof ArrayBuffer)) throw new Refused("invalid", tr("请求无效"));
  if (r.body.byteLength > MAX_FILE_SIZE) throw new Refused("invalid", tr("请求的内容最大 20 MB"));
  return r as Fetching;
}

/** How to stop each request a frame waits for, by its number for it. */
const stops = new WeakMap<HTMLIFrameElement, Map<number, AbortController>>();

export const fetchCalls = {
  fetch: async ({ plugin, frame, signal, may }, args) => {
    if (!may("network")) throw denied("network");
    if (!can.fetch) throw new Refused("unsupported", tr("网页的本机模式无法代为请求网站"));
    const [n, asked] = [args[0] as number, asking(args[1])];
    const stop = new AbortController();
    const gone = () => stop.abort();
    signal.addEventListener("abort", gone);
    const mine = stops.get(frame) ?? new Map<number, AbortController>();
    stops.set(frame, mine.set(n, stop));
    try {
      return await follow(asked, (r) => inTurn(() => made(plugin.id, r, stop.signal)));
    } finally {
      signal.removeEventListener("abort", gone);
      mine.delete(n);
    }
  },
  "fetch.stop": ({ frame }, args) => stops.get(frame)?.get(args[0] as number)?.abort(),
} satisfies CallsOf;
