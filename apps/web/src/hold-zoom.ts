/** Keeps what is on screen from being zoomed by Ctrl with the wheel, or with + and −: ArkWeb does so though the page is not to be
 * zoomed by gestures (docs/harmonyos.md#电脑). For the page, and for each plugin's frame, which alone hears what goes on in it. */
export function holdZoom() {
  addEventListener("wheel", (e) => e.ctrlKey && e.preventDefault(), { passive: false });
  addEventListener("keydown", (e) => e.ctrlKey && ["=", "+", "-"].includes(e.key) && e.preventDefault());
}
