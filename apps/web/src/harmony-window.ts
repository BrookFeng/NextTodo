// The HarmonyOS app draws up to the top of a computer's window, whose three buttons are over the page (docs/harmonyos.md#电脑).
// The page's bars move the window, as Tauri's do by `data-tauri-drag-region`, and so does all beside the buttons.

import { NextTodo } from "./native";

const PRESSED = "a, button, input, textarea, select, label, summary, [role], [tabindex], [contenteditable]";

/** Whether pressing `at`, `y` down the page, is for the window. */
function onBar(at: Element, y: number) {
  const bar = at.closest('[data-tauri-drag-region="deep"]');
  const pressed = at.closest(PRESSED);
  if (pressed && !(bar && pressed.contains(bar))) return false;
  return !!bar || y < parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-area-inset-top"));
}

export function drawTitleBar() {
  document.documentElement.classList.add("harmony-computer");
  addEventListener("pointerdown", (e) => {
    if (e.button === 0 && onBar(e.target as Element, e.clientY)) void NextTodo.moveWindow();
  });
  addEventListener("dblclick", (e) => {
    if (onBar(e.target as Element, e.clientY)) void NextTodo.zoomWindow();
  });
}
