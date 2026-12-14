// The sounds a task makes as it is marked done (docs/ui/settings.md), made as they play: the app carries
// no audio files. Struck notes of sine partials, each dying faster the higher it is. Or the sound of the plugin's
// theme in use (docs/design/plugins.md#插件包).

import { useSyncExternalStore } from "react";
import { inWidget } from "../desktop";

export const DONE_SOUND = "nexttodo.doneSound";

export const SOUNDS = ["ding", "crisp", "drop", "wood", "bubble", "chord"] as const;
export type Sound = (typeof SOUNDS)[number];

export type DoneSound = Sound | "theme";

export const isDoneSound = (s: string | null): s is DoneSound => s === "theme" || SOUNDS.includes(s as Sound);

/** The sound of the plugin's theme in use, as its package has it: decoded as it first plays. */
let themeSound: { bytes: Uint8Array<ArrayBuffer>; decoded?: Promise<AudioBuffer> } | null = null;
const heard = new Set<() => void>();

export function setThemeSound(bytes: Uint8Array<ArrayBuffer> | null) {
  themeSound = bytes && { bytes };
  for (const f of heard) f();
}

/** Whether the theme in use has a sound. */
export const useThemeSound = () =>
  useSyncExternalStore(
    (f) => (heard.add(f), () => void heard.delete(f)),
    () => themeSound !== null,
  );

/** Rises in `attack` seconds, then falls by e every `decay` seconds. */
const envelope = (t: number, attack: number, decay: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

type Partials = [ratio: number, gain: number][];

/** Adds a note at `start` seconds, of `pitch` Hz, or as it goes at `t` seconds in. */
function note(b: Float32Array, rate: number, start: number, pitch: number | ((t: number) => number), length: number, decay: number, partials: Partials = [[1, 1]], attack = 0.004) {
  const phase = partials.map(() => 0);
  const at = Math.floor(start * rate);
  for (let i = 0; i < Math.floor(length * rate) && at + i < b.length; i++) {
    const t = i / rate;
    const f = typeof pitch === "number" ? pitch : pitch(t);
    partials.forEach(([ratio, gain], k) => {
      phase[k] += (2 * Math.PI * f * ratio) / rate;
      b[at + i] += gain * Math.sin(phase[k]) * envelope(t, attack, decay / Math.sqrt(ratio));
    });
  }
}

/** A wood block: two short partials and a click of filtered noise. */
function knock(b: Float32Array, rate: number, pitch: number) {
  note(b, rate, 0, pitch, b.length / rate, 0.035, [[1, 1], [2.76, 0.35]], 0.001);
  const click = Math.floor(0.008 * rate);
  let low = 0;
  for (let i = 0; i < click; i++) {
    low += 0.08 * (Math.random() * 2 - 1 - low);
    b[i] += 1.2 * low * (1 - i / click);
  }
}

const SHAPES: Record<Sound, [seconds: number, draw: (b: Float32Array, rate: number) => void]> = {
  ding: [
    1.2,
    (b, r) => {
      // A short strike, then the octave above ringing on; near its double octave, a glassy flash and a
      // faint partial that rings as long as the note.
      note(b, r, 0, 1175, 0.3, 0.035, [[1, 1], [0.5, 0.13], [3.95, 0.08]], 0.002);
      note(b, r, 0.13, 2350, 1.07, 0.16, [[1, 1], [0.5, 0.1]], 0.0015);
      note(b, r, 0.13, 2350 * 3.96, 0.2, 0.02, [[1, 0.17]], 0.0015);
      note(b, r, 0.13, 2350 * 3.96, 1.07, 0.16, [[1, 0.045]], 0.0015);
    },
  ],
  crisp: [
    0.45,
    (b, r) => {
      note(b, r, 0, 1318.5, 0.35, 0.09, [[1, 1], [3.9, 0.25]]);
      note(b, r, 0.075, 1975.5, 0.37, 0.11, [[1, 1], [3.9, 0.25]]);
    },
  ],
  drop: [0.22, (b, r) => note(b, r, 0, (t) => 520 + 1100 * Math.min(1, t / 0.05) ** 0.6, 0.22, 0.045, [[1, 1]], 0.002)],
  wood: [0.18, (b, r) => knock(b, r, 820)],
  bubble: [0.16, (b, r) => note(b, r, 0, (t) => 260 + 260 * Math.exp(-t / 0.025), 0.16, 0.04, [[1, 1], [2, 0.15]], 0.003)],
  chord: [0.9, (b, r) => [1046.5, 1318.5, 1568].forEach((f, k) => note(b, r, k * 0.06, f, 0.9 - k * 0.06, 0.28, [[1, 1], [2, 0.12]]))],
};

/** The samples of `sound`: all as loud at their peak, fading out over the last 10 ms so none ends in a click. */
function samples(sound: Sound, rate: number) {
  const [seconds, draw] = SHAPES[sound];
  const b = new Float32Array(Math.floor(seconds * rate));
  draw(b, rate);
  const peak = b.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
  const fade = 0.01 * rate;
  return b.map((s, i) => (s / peak) * 0.7 * Math.min(1, (b.length - i) / fade));
}

let context: AudioContext | undefined;
const made = new Map<Sound, AudioBuffer>();

export function play(sound: DoneSound) {
  context ??= new AudioContext();
  // Suspended while the app was away, on iOS.
  if (context.state !== "running") void context.resume();
  if (sound === "theme") {
    // eslint-disable-next-line no-restricted-syntax -- done in the background, as docs/web.md#出错 has it: to the console
    playTheme(context).catch((e: unknown) => console.warn("the theme's sound not played", e));
    return;
  }
  let buffer = made.get(sound);
  if (!buffer) {
    buffer = context.createBuffer(1, Math.floor(SHAPES[sound][0] * context.sampleRate), context.sampleRate);
    buffer.copyToChannel(samples(sound, context.sampleRate), 0);
    made.set(sound, buffer);
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
}

/** The theme's sound, for 3 seconds at most; none with no theme's sound. */
async function playTheme(context: AudioContext) {
  const t = themeSound;
  if (!t) return;
  // A copy, as decoding takes the bytes away.
  t.decoded ??= context.decodeAudioData(t.bytes.slice().buffer);
  const buffer = await t.decoded;
  // Not once the theme has gone meanwhile.
  if (themeSound !== t) return;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  source.stop(context.currentTime + 3);
}

/** Plays the sound chosen for a task marked done here, if any: not in a desktop widget, as not in
 * Android's (docs/ui/settings.md). */
export function playDone() {
  if (inWidget) return;
  const sound = localStorage.getItem(DONE_SOUND);
  if (isDoneSound(sound)) play(sound);
}
