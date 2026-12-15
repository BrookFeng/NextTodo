// How plugins' frames look like NextTodo (docs/design/plugins.md#主题变量和组件): the public theme variables,
// `--nt-` and the name, their values those of NextTodo's own as its theme, scheme and accent make them now; and
// the components' parts, drawn as NextTodo's own elements are.

import { Hct, TonalPalette, argbFromHex } from "@material/material-color-utilities";
import type { Status } from "../domain/board";
import { hexOfArgb, roles } from "../domain/color";
import { FOLDER_COLORS } from "../domain/folder-color";
import { controls, isDark, theme } from "../theme";
import type { Place } from "./api";
import type { Look } from "./protocol";
import { OWN } from "./variables";

/** Lengths, the same in every theme. */
const LENGTHS = { space: "16px", "font-size": "16px", "line-height": "1.4" };

/** The hues of the data in charts, apart and in order: of the folders' colours. */
const CHART = ["blue", "orange", "green", "purple", "pink"].map((key) => FOLDER_COLORS.find(([k]) => k === key)![2]);

/** A chart colour in `hex`'s hue, as light or dark as text on the surface needs. */
const chartTone = (hex: string, dark: boolean) => {
  const hct = Hct.fromInt(argbFromHex(hex));
  return hexOfArgb(TonalPalette.fromHueAndChroma(hct.hue, Math.max(hct.chroma, 48)).tone(dark ? 75 : 50));
};

const STATUSES: Status[] = ["ready", "waiting", "paused", "done", "dropped"];

/** NextTodo's own elements, which its theme draws: put in the page out of sight a moment to be measured. */
const SAMPLES = `<div class="large-title">A</div>
<div class="group-title">A</div>
<div class="group settings"><div class="row"><div class="row-inner">A</div></div><div class="row"><div class="row-inner">A</div></div></div><div class="group"></div>
<div class="group-note">A</div>
<button class="filled-btn">A</button>
<div class="field"><input></div>
<div class="seg" style="--n: 2; --i: 0"><button data-state="checked">A</button><button>A</button></div>
<button class="switch"><span></span></button><button class="switch" data-state="checked"><span data-state="checked"></span></button>
${STATUSES.map((s) => `<button class="check ${s}"><svg class="lucide" stroke-width="2.6"></svg></button>`).join("")}
<svg class="lucide" stroke-width="1.8"></svg>`;

/** Measured on one side or corner: alike all round on the samples. */
const SIDE: Record<string, string> = {
  "border-radius": "border-top-left-radius",
  "border-width": "border-top-width",
  "border-style": "border-top-style",
  "border-color": "border-top-color",
  padding: "padding-top",
};
const BOX = ["width", "height", "border-radius", "border-width", "border-style", "border-color", "background-color", "box-shadow"];
const MOTION = ["transition-property", "transition-duration", "transition-timing-function", "transition-delay"];

/** A part of the components as a sample is drawn: the rule in the components, the sample (`::` and its
 * pseudo-element), and what of it. */
type Part = [rule: string, sample: string, properties: string[]];
const PARTS: Part[] = [
  [".label", ".group-title", ["font-size", "font-weight", "letter-spacing", "text-transform", "color", "margin-top", "margin-bottom"]],
  [".note", ".group-note", ["font-size", "line-height", "color", "margin-top"]],
  [".apart", ".group + .group", ["margin-top"]],
  [".filled", ".filled-btn", ["box-shadow"]],
  [".seg", ".seg", ["border-radius", "background-color", "padding"]],
  [".seg button", ".seg button:not([data-state])", ["border-radius", "min-height", "font-weight", "color"]],
  [".seg .on", ".seg::before", ["background-color", "background-image", "background-size", "background-position", "background-repeat", "box-shadow"]],
  [".seg .on", ".seg button[data-state]", ["color"]],
  [".switch", ".switch:not([data-state])", [...BOX, ...MOTION]],
  [".switch.on", ".switch[data-state]", [...BOX, ...MOTION]],
  [".thumb", ".switch:not([data-state]) span", ["top", "left", ...BOX, "transform", ...MOTION]],
  [".on .thumb", ".switch[data-state] span", ["top", "left", ...BOX, "transform", ...MOTION]],
  ...STATUSES.flatMap((s): Part[] => [
    [`.check.${s}`, `.check.${s}`, [...BOX, "color"]],
    [`.check.${s} svg`, `.check.${s} svg`, ["transform", "stroke-width"]],
  ]),
];

/** How NextTodo looks now, for frames to look the same: one in `place`, in `panel` when it is one. */
export function look(place: Place, panel?: Element): Look {
  const css = getComputedStyle(document.documentElement);
  const dark = isDark();
  const variables: Record<string, string> = {};
  for (const [name, own] of Object.entries(OWN)) variables[`--nt-${name}`] = css.getPropertyValue(own).trim();
  for (const [name, value] of Object.entries(LENGTHS)) variables[`--nt-${name}`] = value;
  CHART.forEach((hex, i) => (variables[`--nt-chart-${i + 1}`] = chartTone(hex, dark)));
  // As folders' icons have them, `nt-glyph` too.
  for (const [key, , hex] of FOLDER_COLORS) variables[`--nt-color-${key}`] = roles(hex)[dark ? "dark" : "light"];

  const samples = document.createElement("div");
  samples.inert = true;
  samples.style.cssText = "position: fixed; top: 0; left: 0; width: 400px; visibility: hidden; pointer-events: none";
  samples.innerHTML = SAMPLES;
  document.body.append(samples);
  const at = (selector: string) => samples.querySelector(selector)!;
  const read = (selector: string) => {
    const [, element, pseudo] = /^(.+?)(::.+)?$/.exec(selector)!;
    return getComputedStyle(at(element), pseudo);
  };
  const card = read(".group");
  const title = read(".large-title");
  const left = (selector: string) => at(selector).getBoundingClientRect().left - at(".group").getBoundingClientRect().left;
  Object.assign(variables, {
    "--nt-radius": card.borderTopLeftRadius,
    "--nt-card-edge": card.boxShadow,
    "--nt-card-margin": card.marginLeft,
    "--nt-separator-inset": read(".row + .row::before").left,
    "--nt-radius-small": read(".field input").borderTopLeftRadius,
    "--nt-radius-button": read(".filled-btn").borderTopLeftRadius,
    "--nt-title-font": title.fontFamily,
    "--nt-title-weight": title.fontWeight,
    // In ems, for titles of any size.
    "--nt-title-tracking": title.letterSpacing === "normal" ? "normal" : `${Number((parseFloat(title.letterSpacing) / parseFloat(title.fontSize)).toFixed(4))}em`,
    "--nt-icon-stroke": read("svg.lucide[stroke-width='1.8']").strokeWidth,
  });
  const parts = PARTS.map(([rule, selector, properties]) => {
    const style = read(selector);
    return `${rule} { ${properties.map((p) => `${p}: ${style.getPropertyValue(SIDE[p] ?? p)};`).join(" ")} }`;
  });
  // Where the card's title and note start in it.
  parts.push(`.label { padding-inline: ${left(".group-title")}px; }`, `.note { padding-inline: ${left(".group-note")}px; }`);
  samples.remove();
  let room = "";
  if (place === "panel" && panel) {
    // Its sides as far from the edges as cards are; cards edge to edge, out to the panel's.
    const x = getComputedStyle(panel).getPropertyValue("--panel-x").trim();
    room = x;
    variables["--nt-card-margin"] = parseFloat(variables["--nt-card-margin"]) ? "0px" : `-${x}`;
  }
  return { dark, theme: theme(), controls: controls(), variables, parts: parts.join("\n"), room };
}
