// A picture of some text on the page, as the browser laid it out, to keep or send: the text drawn character by
// character where it is, in its own font and colour, with the lists' markers. Drawing the page itself, through
// an SVG's foreignObject, taints the canvas in WebKit, which can't then give the picture.

/** A book page's width, in CSS pixels: some 40 characters of Chinese a line. */
const PAGE = 600;

/** A PNG of what `el` shows, all of it, cut short or not, laid out no wider than `PAGE` so that its lines read as
 * well on a phone as on a wide screen, `title` above it and `foot` below in fainter text, on the colour `under` has
 * over the page's, at twice the page's size or more. */
export async function pictureOf(el: HTMLElement, under: HTMLElement, title: string, foot: string): Promise<Blob> {
  const width = el.style.width;
  el.style.width = `${Math.min(el.getBoundingClientRect().width, PAGE)}px`;
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const pad = 20;
  const head = 36;
  const text: { ch: string; x: number; y: number; font: string; color: string; node: Node }[] = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let bottom = 0;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = getComputedStyle(n.parentElement!);
    const font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    let at = 0;
    for (const ch of n.textContent!) {
      range.setStart(n, at);
      range.setEnd(n, (at += ch.length));
      const r = range.getClientRects()[0];
      if (!r || !ch.trim()) continue;
      text.push({ ch, x: r.left - box.left, y: r.top - box.top + r.height / 2, font, color: s.color, node: n });
      bottom = Math.max(bottom, r.bottom - box.top);
    }
  }
  const markers = [...el.querySelectorAll("li")].flatMap((li) => {
    const first = text.find((t) => li.contains(t.node));
    if (!first) return [];
    const s = getComputedStyle(li);
    const list = li.parentElement!;
    const mark = s.listStyleType === "decimal" ? `${[...list.children].indexOf(li) + 1}.` : s.listStyleType === "circle" ? "◦" : "•";
    return [{ mark, x: li.getBoundingClientRect().left - box.left - 6, y: first.y, font: first.font, color: s.color }];
  });
  // Put back before the page is drawn again: nothing was awaited since.
  el.style.width = width;
  const scale = Math.max(2, devicePixelRatio);
  const wide = box.width + 2 * pad;
  const height = pad + head + bottom + pad + 24;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(wide * scale);
  canvas.height = Math.ceil(height * scale);
  const c = canvas.getContext("2d")!;
  c.scale(scale, scale);
  // Cards are see-through over the page.
  for (const on of [document.body, under]) {
    c.fillStyle = getComputedStyle(on).backgroundColor;
    c.fillRect(0, 0, wide, height);
  }
  c.textBaseline = "middle";
  c.fillStyle = style.color;
  c.font = `600 17px ${style.fontFamily}`;
  // The title and foot line up with the text, inside `el`'s padding.
  const left = pad + parseFloat(style.paddingLeft);
  c.fillText(title, left, pad + 12, box.width);
  for (const t of text) {
    c.font = t.font;
    c.fillStyle = t.color;
    c.fillText(t.ch, pad + t.x, pad + head + t.y);
  }
  c.textAlign = "right";
  for (const m of markers) {
    c.font = m.font;
    c.fillStyle = m.color;
    c.fillText(m.mark, pad + m.x, pad + head + m.y);
  }
  c.textAlign = "left";
  c.globalAlpha = 0.5;
  c.fillStyle = style.color;
  c.font = `13px ${style.fontFamily}`;
  c.fillText(foot, left, height - pad);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("the picture made no PNG"))), "image/png"));
}
