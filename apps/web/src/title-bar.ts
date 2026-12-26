// Where the page draws up to the top of the window, under the window's three buttons at its top right: in the HarmonyOS app on
// a computer the system's (docs/harmonyos.md#电脑), in the Windows app the page's own (docs/desktop.md#窗口和图标). Its bars, as
// marked for Tauri by `data-tauri-drag-region`, move the window, and so does all beside the buttons.

import { getCurrentWindow } from "@tauri-apps/api/window";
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
  // The bars Tauri moves the window by itself.
  addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail > 2 || (e.target as Element).closest(BAR) || !onBar(e, bar.offsetHeight)) return;
    e.preventDefault();
    void invoke(e.detail === 2 ? "plugin:window|internal_toggle_maximize" : "plugin:window|start_dragging");
  });
  addEventListener("contextmenu", (e) => {
    if (!onBar(e, bar.offsetHeight)) return;
    e.preventDefault();
    void invoke("window_menu");
  });
}
