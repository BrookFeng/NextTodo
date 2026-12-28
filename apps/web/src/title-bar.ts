// Where the page draws up to the top of the window, under the window's three buttons at its top right: in the HarmonyOS app on
// a computer the system's (docs/harmonyos.md#电脑), in the Windows app the page's own (docs/desktop.md#窗口和图标). Its bars, as
// marked for Tauri by `data-tauri-drag-region`, move the window, and so does all beside the buttons.

import { type Window, PhysicalPosition, getCurrentWindow } from "@tauri-apps/api/window";
import { tr } from "./i18n";
import { NextTodo, invoke } from "./native";

const BAR = '[data-tauri-drag-region="deep"]';
const PRESSED = "a, button, input, textarea, select, label, summary, [role], [tabindex], [contenteditable], .col-edge";

/** Whether what is pressed at `e` is for the window: a bar, or beside the buttons, which are `high`. */
function onBar(e: MouseEvent, high: number) {
  const at = e.target as Element;
  const bar = at.closest(BAR);
  const pressed = at.closest(PRESSED);
  if (pressed && !(bar && pressed.contains(bar))) return false;
  return !!bar || e.clientY < high;
}

export function drawHarmonyTitleBar() {
  const root = document.documentElement;
  root.classList.add("buttons-right");
  const high = () => parseFloat(getComputedStyle(root).getPropertyValue("--safe-area-inset-top"));
  addEventListener("pointerdown", (e) => {
    if (e.button === 0 && onBar(e, high())) void NextTodo.moveWindow();
  });
  addEventListener("dblclick", (e) => {
    if (onBar(e, high())) void NextTodo.zoomWindow();
  });
}

/** How far a finger goes before it is no tap. */
const SLOP = 8;

/** Has the window follow a finger or a pen put `down` on one of its bars, which stays where on the window it was put; `taken` is called as it
 * begins to. The system, which drags it by the mouse, hears of those too late. */
function takeAlong(window: Window, down: PointerEvent, taken: () => void) {
  // No mouse events after a tap, by which the system would.
  down.preventDefault();
  // As a part of the window's width: one that is maximized is restored first, and narrower then.
  const along = down.clientX / innerWidth;
  const found = Promise.all([window.outerPosition(), window.isMaximized()]);
  let at: PhysicalPosition | undefined, moving = false, moved = 0;
  const follow = async (e: PointerEvent) => {
    // Where on the window it was before the window last moved says nothing.
    if (e.pointerId !== down.pointerId || moving || e.timeStamp < moved) return;
    if (!at && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < SLOP) return;
    moving = true;
    if (!at) {
      taken();
      const [place, maximized] = await found;
      if (maximized) await restore(window);
      at = place;
    }
    at = new PhysicalPosition(at.x + (e.clientX - along * innerWidth) * devicePixelRatio, at.y + (e.clientY - down.clientY) * devicePixelRatio);
    await window.setPosition(new PhysicalPosition(Math.round(at.x), Math.round(at.y)));
    moved = performance.now();
    moving = false;
  };
  const up = new AbortController();
  for (const kind of ["pointermove", "pointerup"] as const) addEventListener(kind, follow, { signal: up.signal });
  for (const end of ["pointerup", "pointercancel"] as const) addEventListener(end, (e) => e.pointerId === down.pointerId && up.abort(), { signal: up.signal });
}

/** Restores the window, maximized, which it is once the page hears of its new size. */
async function restore(window: Window) {
  const sized = new Promise((done) => addEventListener("resize", done, { once: true }));
  await window.unmaximize();
  await sized;
}

type Button = "minimize" | "maximize" | "close";

/** How they are to be drawn, as the app says (src-tauri/src/title_bar.rs). */
interface Look {
  over: Button | null;
  pressed: Button | null;
  maximized: boolean;
}

/** Their lines, in a square of 10. */
const LINES = { minimize: "M0 5h10", maximize: "M.5.5h9v9h-9z", restore: "M2.5 2.5v-2h7v7h-2M.5 2.5h7v7h-7z", close: "M0 0l10 10M10 0L0 10" };

/** Draws the Windows app's: the pointer is a window's of the app's over them, which presses them (src-tauri/src/title_bar.rs), and
 * only what else presses a button, a screen reader say, does here. */
export function drawWindowsTitleBar() {
  document.documentElement.classList.add("buttons-right", "windows");
  const bar = document.createElement("div");
  bar.className = "window-buttons";
  // What is live is not hidden from a screen reader with the rest of the page behind a dialog or a menu (`aria-hidden`, Radix's).
  bar.setAttribute("aria-live", "off");
  const names: [Button, string][] = [["minimize", tr("最小化")], ["maximize", tr("最大化")], ["close", tr("关闭")]];
  const buttons = names.map(([name, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.addEventListener("click", () => void invoke("press_window_button", { button: name }));
    bar.append(button);
    return { name, label, button };
  });
  const draw = ({ over, pressed, maximized }: Look) => {
    for (const { name, label, button } of buttons) {
      const restores = name === "maximize" && maximized;
      button.setAttribute("aria-label", restores ? tr("还原", { context: "window" }) : label);
      button.className = [name, name === over && "over", name === pressed && "pressed"].filter(Boolean).join(" ");
      button.innerHTML = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="${LINES[restores ? "restore" : name]}" /></svg>`;
    }
  };
  draw({ over: null, pressed: null, maximized: false });
  document.body.append(bar);
  const window = getCurrentWindow();
  void window.listen<Look>("window-buttons", (e) => draw(e.payload));
  void invoke<Look>("window_buttons").then(draw);
  void window.onFocusChanged((e) => bar.classList.toggle("inactive", !e.payload));
  // A finger that took the window along was held still on it, which counts for a tap, or brings the menu, as it is lifted.
  let taken = false;
  addEventListener("pointerdown", (e) => {
    taken = false;
    // The pages to sign in and unlock on are bars all over, which a finger scrolls but at the very top.
    const scrolls = e.clientY >= bar.offsetHeight && (e.target as Element).closest(".login");
    if (e.pointerType !== "mouse" && e.isPrimary && !scrolls && onBar(e, bar.offsetHeight)) takeAlong(window, e, () => (taken = true));
  });
  addEventListener("click", (e) => {
    if (!taken && e.detail === 2 && (e as PointerEvent).pointerType !== "mouse" && onBar(e, bar.offsetHeight)) void invoke("plugin:window|internal_toggle_maximize");
  });
  // By the bars Tauri has the mouse move it.
  addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail > 2 || (e.target as Element).closest(BAR) || !onBar(e, bar.offsetHeight)) return;
    e.preventDefault();
    void invoke(e.detail === 2 ? "plugin:window|internal_toggle_maximize" : "plugin:window|start_dragging");
  });
  addEventListener("contextmenu", (e) => {
    if (!onBar(e, bar.offsetHeight)) return;
    e.preventDefault();
    if (!taken) void invoke("window_menu", { x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio });
  });
}
