// The way sounds take out to the speakers, as loud as they are to be (docs/ui/settings.md#声音和触感): NextTodo's own, and in plugins'
// frames those they make themselves (plugins/own-sounds.ts), whose script this goes into.

/** By how much `level`, 100 being as it is, multiplies what is played: twice as loud to the ear takes 10 dB. */
export const gainOf = (level: number) => (level / 100) ** (Math.log2(10) / 2);

/** Rounds off what would go over full, where it would crackle: as it is up to `BEND`, then rising ever less, short of `FULL`; for what
 * is up to `REACH` times full. */
const BEND = 0.6;
const FULL = 0.95;
const REACH = 4;
const rounded = (x: number) => (Math.abs(x) <= BEND ? x : Math.sign(x) * (BEND + (FULL - BEND) * Math.tanh((Math.abs(x) - BEND) / (FULL - BEND))));
const CURVE = Float32Array.from({ length: 4097 }, (_, i) => rounded(((i / 4096) * 2 - 1) * REACH));

/** A way out of `context` that has what goes in as loud as `level`, times `gain`; and how to have it at another level. */
export function wayOut(context: BaseAudioContext, level: number, gain = 1) {
  const way = new GainNode(context);
  let rounds: AudioNode | undefined;
  const rounding = () => {
    const small = new GainNode(context, { gain: 1 / REACH });
    small.connect(new WaveShaperNode(context, { curve: CURVE, oversample: "4x" })).connect(context.destination);
    return small;
  };
  const set = (level: number) => {
    way.gain.value = gain * gainOf(level);
    way.disconnect();
    way.connect(level > 100 ? (rounds ??= rounding()) : context.destination);
  };
  set(level);
  return { way, set };
}
