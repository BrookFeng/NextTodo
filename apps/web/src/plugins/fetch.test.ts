import { expect, test } from "vitest";
import { follow } from "./calls/fetch";
import type { Fetching } from "./protocol";

const text = (b: ArrayBuffer) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const asked: Fetching = {
  url: "https://a.example.com/dav/",
  method: "POST",
  redirect: "follow",
  headers: [
    ["authorization", "Basic x"],
    ["content-type", "text/xml"],
    ["depth", "1"],
  ],
  body: bytes("<a/>"),
};

/** What `r` comes to where each address answers as `sites` says: a status and where it sends on to; and the requests made. */
async function through(r: Fetching, sites: Record<string, [number, string?]>) {
  const made: string[] = [];
  const come = follow(r, async ({ url, method, headers, body }) => {
    made.push([method, url, ...headers.map(([name]) => name), text(body)].filter(Boolean).join(" "));
    const [status, to] = sites[url];
    return { status, headers: to === undefined ? [] : [["location", to]], body: bytes(url) };
  });
  return { made, come: await come.then(({ status, url, redirected, body }) => ({ status, url, redirected, body: text(body) }), (e: { code: string }) => e.code) };
}

// As the Fetch standard sends a request on, which the browser does by itself for a frame's own.
test("a plugin's request goes on to where it is sent, what signs in at one site told to no other", async () => {
  const home = "https://a.example.com/principal";
  const elsewhere = "https://b.example.com/dav/";
  const answered = (url: string) => ({ status: 200, url, redirected: true, body: url });
  expect(await through(asked, { [asked.url]: [302, "/principal"], [home]: [200] })).toEqual({
    made: [`POST ${asked.url} authorization content-type depth <a/>`, `GET ${home} authorization depth`],
    come: answered(home),
  });
  expect(await through(asked, { [asked.url]: [307, elsewhere], [elsewhere]: [200] })).toEqual({
    made: [`POST ${asked.url} authorization content-type depth <a/>`, `POST ${elsewhere} content-type depth <a/>`],
    come: answered(elsewhere),
  });
  // Another method stays, as CalDAV's do on their way from `/.well-known/caldav`.
  expect((await through({ ...asked, method: "PROPFIND" }, { [asked.url]: [301, home], [home]: [207] })).made[1]).toBe(`PROPFIND ${home} authorization content-type depth <a/>`);
});

test("a plugin may have the answer that sends it on, or none, and isn't sent on for ever", async () => {
  const sites = { [asked.url]: [301, asked.url] as [number, string] };
  expect((await through({ ...asked, redirect: "manual" }, sites)).come).toEqual({ status: 301, url: asked.url, redirected: false, body: asked.url });
  expect((await through({ ...asked, redirect: "error" }, sites)).come).toBe("failed");
  const round = await through(asked, sites);
  expect([round.come, round.made.length]).toEqual(["failed", 21]);
  expect((await through(asked, { [asked.url]: [304] })).come).toMatchObject({ status: 304, redirected: false });
});

test("where a request is sent on to may be written as it is, unencoded", async () => {
  const raw = [...new TextEncoder().encode("/日历.ics")].map((b) => String.fromCharCode(b)).join("");
  const there = `https://a.example.com/${encodeURI("日历.ics")}`;
  expect((await through({ ...asked, method: "GET" }, { [asked.url]: [302, raw], [there]: [200] })).come).toMatchObject({ status: 200, url: there });
  expect((await through({ ...asked, method: "GET" }, { [asked.url]: [302, "/caf\u00e9"], "https://a.example.com/caf%C3%A9": [200] })).come).toMatchObject({ status: 200 });
});
