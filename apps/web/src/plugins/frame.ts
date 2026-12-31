// What goes into a plugin's frame (docs/design/plugins/runtime.md): its HTML file, with NextTodo's content
// security policy, look, `nt` and components put in before anything of its own.

import { AUTH_REDIRECT, type Context } from "./api";
import client from "./client.ts?script";
import components from "./components.ts?script";
import css from "./frame.css?raw";
import type { Look, Start } from "./protocol";
import { app } from "../api/http";
import { chosenFaces } from "../chosen-font";
import { fixedZone } from "../time-zone";

/** What a frame may load from the sites a plugin connects to: all of them for `*`, over HTTPS. */
const sources = (network: string[]) => (network.includes("*") ? ["https:", "wss:"] : network.flatMap((site) => [`https://${site}`, `wss://${site}`]));

/** Its own scripts and styles, written in it; connections, pictures, sound and video only to the sites it says, with
 * `network` (none without); and the fonts at `fonts`. */
export function policy(network: string[], fonts: string[] = []): string {
  const sites = sources(network).join(" ");
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    `connect-src ${sites || "'none'"}`,
    `img-src data: blob: ${sites}`.trim(),
    ["font-src data:", ...fonts].join(" "),
    `media-src data: blob: ${sites}`.trim(),
  ].join("; ");
}

const attribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** The frame's document: `html`, the plugin's file, after what NextTodo puts first, before anything of
 * the file's: the head the parser makes for it takes the file's `<html>` and `<head>` in. */
export function srcdoc(html: string, { network, context, look, level }: { network: string[]; context: Context; look: Look; level: number }): string {
  const start: Start = { zone: fixedZone, context, look, faces: chosenFaces, redirect: AUTH_REDIRECT, level, held: app === "harmony" };
  return (
    "<!doctype html>" +
    `<meta http-equiv="Content-Security-Policy" content="${attribute(policy(network, chosenFaces.map((f) => f.url)))}">` +
    `<style>${css.replaceAll("</", "<\\/")}</style>` +
    `<script data-nt="${attribute(JSON.stringify(start))}">${client}</script>` +
    `<script>${components}</script>` +
    html.replace(/^\s*<!doctype[^>]*>/i, "")
  );
}
