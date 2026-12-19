/** The phone apps' launch screen, which index.html shows (docs/ui.md#启动画面), goes as soon as the first page is
 * drawn, its animation done or not. */
export function landed() {
  const launch = document.getElementById("launch");
  if (!launch) return;
  launch.classList.add("out");
  launch.addEventListener("animationend", (e) => e.target === launch && launch.remove());
}
