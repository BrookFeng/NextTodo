/** When the parts of the launch screen's picture start to move, in milliseconds (index.html). */
const STARTS_MS = 275;
/** How long the rest of their way may take once the first page is there. */
const FINISH_MS = 200;
/** How much further they are on the screen than the page is told: a few frames. */
const AHEAD_MS = 50;

const frame = () => new Promise<number>(requestAnimationFrame);

/** Takes what `move` has got as far as `at` straight to where it ends up, and leaves it there. */
async function finish(move: Animation, at: number) {
  const effect = move.effect as KeyframeEffect;
  const { opacity, transform } = effect.getKeyframes().at(-1)!;
  const left = Math.max(0, Number(effect.getComputedTiming().endTime) - at);
  move.currentTime = at;
  move.commitStyles();
  move.cancel();
  const rest = effect.target!.animate({ opacity, transform }, { duration: Math.min(left, FINISH_MS), easing: "ease-out", fill: "forwards" });
  await rest.finished;
  rest.commitStyles();
  rest.cancel();
}

/** Once what was just shown under `launch` has been drawn: an animation made with it starts as it is about to be, and then three
 * frames in a row come quickly again. Not waiting for long on a slow phone. */
async function drawn(launch: HTMLElement) {
  const probe = launch.firstElementChild!.animate({ opacity: [1, 0.99] }, 1000);
  await probe.ready;
  const from = await frame();
  for (let last = from, quick = 0; quick < 3 && last - from < 300; ) {
    const now = await frame();
    quick = now - last < 34 ? quick + 1 : 0;
    last = now;
  }
  probe.cancel();
}

let going = false;

/** The phone apps' launch screen, which index.html shows (docs/ui.md#启动画面), goes as soon as the first page is there: the parts
 * of an animation under way go straight to where they end up, one yet to start is left out. The page is drawn under it only
 * once nothing moves, as the first time it is holds up what does: a phone draws both in one thread. */
export async function landed() {
  const launch = document.getElementById("launch");
  if (!launch || going) return;
  going = true;
  try {
    // Animations tell how far they are as of the last frame, before the scripts kept the page busy.
    await frame();
    const moves = launch.getAnimations({ subtree: true });
    const at = Math.max(0, ...moves.map((m) => Number(m.currentTime))) + AHEAD_MS;
    if (at < STARTS_MS) for (const m of moves) m.cancel();
    else await Promise.all(moves.map((m) => finish(m, at)));
    launch.classList.add("still");
    await drawn(launch);
    launch.classList.add("out");
    await Promise.all(launch.getAnimations({ subtree: true }).map((m) => m.finished));
  } finally {
    // Whatever fails, the page is not left covered.
    launch.remove();
  }
}
