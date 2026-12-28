// The sounds a plugin makes itself, in its frame, before its scripts run (docs/design/plugins/runtime.md#声音): what its Web Audio
// and its audio and video send to the speakers goes a way out as loud as the user has the plugin here (ui/way-out.ts), its scripts
// none the wiser. On iOS a page has no say over how loud audio and video play.

import { gainOf, wayOut } from "../ui/way-out";

/** Has the page's sounds as loud as `level`, calling `sounded` once, as it first makes one; how to have them at another. */
export function takeOver(level: number, sounded: () => void): (level: number) => void {
  let now = level;
  let told = false;
  const sounds = () => {
    if (!told) sounded();
    told = true;
  };

  /** Each context's way out, those a plugin is done with let go. */
  const ways = new WeakMap<BaseAudioContext, ReturnType<typeof wayOut>>();
  const contexts = new Set<WeakRef<BaseAudioContext>>();
  const { connect, disconnect } = AudioNode.prototype as unknown as Record<"connect" | "disconnect", (this: AudioNode, ...to: unknown[]) => unknown>;
  // As the way out itself is made and set, its own connections are what they say.
  let ours = false;
  const own = <T>(f: () => T): T => {
    ours = true;
    try {
      return f();
    } finally {
      ours = false;
    }
  };
  const out = (node: AudioNode, to: unknown) => {
    if (ours || !(to instanceof AudioDestinationNode) || !(node.context instanceof AudioContext)) return undefined;
    const { context } = node;
    let way = ways.get(context);
    if (!way) {
      way = own(() => wayOut(context, now));
      ways.set(context, way);
      contexts.add(new WeakRef(context));
    }
    return way.way;
  };
  Object.assign(AudioNode.prototype, {
    connect(this: AudioNode, to: unknown, ...at: number[]) {
      const way = out(this, to);
      if (!way) return connect.call(this, to, ...at);
      sounds();
      connect.call(this, way, ...at);
      return to;
    },
    disconnect(this: AudioNode, ...from: unknown[]) {
      const way = out(this, from[0]);
      return disconnect.apply(this, way ? [way, ...from.slice(1)] : from);
    },
  });

  /** What each is set to by the plugin, which is what it finds; those whose sound goes into its Web Audio, whose way out has it. */
  const volumes = new WeakMap<HTMLMediaElement, number>();
  const routed = new WeakSet<HTMLMediaElement>();
  const taken = new Set<WeakRef<HTMLMediaElement>>();
  const known = new WeakSet<HTMLMediaElement>();
  const media = HTMLMediaElement.prototype;
  const [volume, autoplay] = ["volume", "autoplay"].map((of) => Object.getOwnPropertyDescriptor(media, of)!);
  const asked = (e: HTMLMediaElement) => volumes.get(e) ?? 1;
  const apply = (e: HTMLMediaElement) => volume.set!.call(e, routed.has(e) ? asked(e) : Math.min(1, asked(e) * gainOf(now)));
  /** Has `e`, about to play, as loud, in the page or not; heard from then, or once no longer muted. */
  const take = (e: HTMLMediaElement) => {
    if (known.has(e)) return;
    known.add(e);
    taken.add(new WeakRef(e));
    apply(e);
    for (const on of ["play", "volumechange"]) e.addEventListener(on, () => !e.paused && !e.muted && sounds());
  };
  Object.defineProperty(media, "volume", {
    ...volume,
    get(this: HTMLMediaElement) {
      return asked(this);
    },
    set(this: HTMLMediaElement, v: number) {
      // What is no volume is turned down as ever.
      volume.set!.call(this, v);
      volumes.set(this, Number(v));
      apply(this);
    },
  });
  const { play } = media;
  media.play = function () {
    take(this);
    return play.call(this);
  };
  // Those that play of themselves, or by their own buttons.
  Object.defineProperty(media, "autoplay", {
    ...autoplay,
    set(this: HTMLMediaElement, on: boolean) {
      take(this);
      autoplay.set!.call(this, on);
    },
  });
  document.addEventListener("play", (e) => e.target instanceof HTMLMediaElement && take(e.target), true);
  const { createMediaElementSource } = AudioContext.prototype;
  AudioContext.prototype.createMediaElementSource = function (e) {
    routed.add(e);
    apply(e);
    return createMediaElementSource.call(this, e);
  };

  return (level) => {
    now = level;
    for (const ref of contexts) {
      const context = ref.deref();
      if (context) own(() => ways.get(context)!.set(level));
      else contexts.delete(ref);
    }
    for (const ref of taken) {
      const e = ref.deref();
      if (e) apply(e);
      else taken.delete(ref);
    }
  };
}
