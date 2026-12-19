// What a plugin draws its badges and cards as (docs/design/plugins/runtime.md#事项上的内容), made safe for NextTodo's
// own page and for other plugins' frames: the HTML built again of the tags and attributes that lay out text and
// pictures, and its style sheet and styles kept to what loads nothing from the web. The main page lets pictures come
// from anywhere, so a style's `url()` would let a plugin without `network` send out what it read; and a plugin's
// frame runs what is in it as that plugin, which another's card would run as it.

import { OWN } from "./variables";

/** The tags kept, each with the attributes of its own besides `ALL`. */
const TAGS = new Map<string, readonly string[]>([
  ...["span", "div", "b", "strong", "i", "em", "s", "u", "small", "sub", "sup", "br"].map((t) => [t, []] as const),
  ["img", ["src", "alt", "width", "height"]],
  ["progress", ["value", "max"]],
  ["meter", ["value", "min", "max", "low", "high", "optimum"]],
]);
const ALL = ["class", "style", "data-action"];
const HTML = "http://www.w3.org/1999/xhtml";

/** What in a style loads from the web: an address but a `data:` one, or what takes one written as text. */
const LOADS = /url\((?!\s*["']?data:)|image-set\(|image\(|src\(/i;

/** `css` with its escapes read: a custom property, and a value with `var()` in it, keep them as written, and one
 * spelling `url(` so is an address all the same. */
const unescaped = (css: string) =>
  css.replace(/\\(?:([0-9a-f]{1,6})\s?|([^]))/gi, (_, hex: string | undefined, c: string) => {
    if (hex === undefined) return c;
    const n = parseInt(hex, 16);
    return n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd";
  });

/** Takes out of `style` what loads from the web: the declarations saying so, or all of them where it is in a
 * shorthand with `var()`, whose longhands say nothing on their own. */
function clean(style: CSSStyleDeclaration) {
  const loads = () => LOADS.test(unescaped(style.cssText));
  if (!loads()) return;
  for (const name of Array.from(style)) if (LOADS.test(unescaped(style.getPropertyValue(name)))) style.removeProperty(name);
  if (loads()) style.cssText = "";
}

/** Takes out of `rules` those reaching the host they are drawn in, those of kinds not kept, and what loads from the web. */
function cleanRules(rules: CSSRuleList, remove: (i: number) => void) {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (rule instanceof CSSStyleRule ? /:host/i.test(rule.selectorText) : !(rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule || rule instanceof CSSKeyframesRule)) {
      remove(i);
      continue;
    }
    if (rule instanceof CSSStyleRule) {
      clean(rule.style);
      // Those nested in it, where the browser nests rules: Chrome 112 and Safari 16.5 on.
      if (rule.cssRules) cleanRules(rule.cssRules, (j) => rule.deleteRule(j));
    }
    if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) cleanRules(rule.cssRules, (j) => rule.deleteRule(j));
    if (rule instanceof CSSKeyframesRule) for (const frame of Array.from(rule.cssRules)) if (frame instanceof CSSKeyframeRule) clean(frame.style);
  }
}

/** Style sheet `css` of a plugin's badges or cards, cleaned. */
export function cleanSheet(css: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  cleanRules(sheet.cssRules, (i) => sheet.deleteRule(i));
  return sheet;
}

let base: CSSStyleSheet | undefined;
/** What every badge's HTML has: the theme's colours and fonts under the names plugins know them by, as in their
 * frames (variables.ts). */
export function baseSheet(): CSSStyleSheet {
  if (!base) {
    base = new CSSStyleSheet();
    base.replaceSync(`:host { ${Object.entries(OWN).map(([name, own]) => `--nt-${name}: var(${own});`).join(" ")} }`);
  }
  return base;
}

/** `html` built again of the tags and attributes kept, the others left out with what is in them. */
export function cleanContent(html: string): DocumentFragment {
  // Its content inert: nothing in it loads or runs.
  const template = document.createElement("template");
  template.innerHTML = html;
  const out = document.createDocumentFragment();
  copy(template.content, out);
  return out;
}

/** `cleanContent(html)` as text, for a frame to draw another plugin's card with. */
export function cleanHtml(html: string): string {
  const box = document.createElement("div");
  box.append(cleanContent(html));
  return box.innerHTML;
}

/** `cleanSheet(css)` as text, for a frame to draw another plugin's card with. */
export const cleanCss = (css: string) => Array.from(cleanSheet(css).cssRules, (r) => r.cssText).join("\n");

function copy(from: Node, to: Node) {
  for (const node of Array.from(from.childNodes)) {
    if (node instanceof Text) to.appendChild(document.createTextNode(node.data));
    if (!(node instanceof Element) || node.namespaceURI !== HTML) continue;
    const own = TAGS.get(node.localName);
    // Before the page has it, which loads a picture as soon as it has an address.
    if (!own || (node.localName === "img" && !node.getAttribute("src")?.startsWith("data:image/"))) continue;
    const made = document.createElement(node.localName);
    for (const name of [...ALL, ...own]) {
      const value = node.getAttribute(name);
      if (value !== null) made.setAttribute(name, value);
    }
    clean(made.style);
    if (!made.style.length) made.removeAttribute("style");
    copy(node, made);
    to.appendChild(made);
  }
}
