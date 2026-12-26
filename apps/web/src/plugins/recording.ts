// Recording with the microphone for a plugin, `nt.device.record` (docs/design/plugins/runtime.md#录音). NextTodo records, and says so
// for as long as it does (views/Recording.tsx): plugins' frames are given no microphone.

import { useSyncExternalStore } from "react";
import type { PluginId } from "../api/types/PluginId";
import { phoneApp } from "../api/http";
import { isoDate, isoTime } from "../domain/dates";
import { UserError, tr } from "../i18n";
import { can } from "./can";

/** The longest a recording may be, in seconds: about 19 MB on Windows and iOS, whose AAC takes 90 kbit/s and more whatever it is
 * asked for, of the 20 an attachment may be. And how long one goes on for unless it is told. */
export const MOST_SECONDS = 1500;
export const SECONDS = 600;

/** The formats, best first: AAC, which plays everywhere but which not every browser records. */
const FORMATS = [
  ["audio/mp4;codecs=mp4a.40.2", "m4a"],
  ["audio/webm;codecs=opus", "webm"],
  ["audio/mp4", "m4a"],
] as const;

/** Enough for speech, in bits a second. */
const RATE = 48_000;

interface Going {
  plugin: PluginId;
  since: number;
  /** Ends it, what was recorded kept or not. */
  end(keep: boolean): void;
}

let going: Going | null = null;
/** Whether one is starting, the user asked perhaps. */
let starting = false;
const listeners = new Set<() => void>();

function turn(to: Going | null) {
  going = to;
  for (const l of listeners) l();
}

const onTurn = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** What is being recorded now in this window. */
export const useRecording = () => useSyncExternalStore(onTurn, () => going);
export const recordingNow = () => starting || going !== null;

export interface Recorded {
  /** What was recorded, once it has ended; none of one thrown away. */
  file: Promise<File | null>;
  end(keep: boolean): void;
}

/** Starts recording for `plugin`, for `seconds` at most, till `signal`, which throws it away; on a phone, till NextTodo leaves the
 * screen too, the system letting no app listen from out of sight. None where the user doesn't allow it. */
export async function record(plugin: PluginId, seconds: number, signal: AbortSignal): Promise<Recorded | null> {
  starting = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((e: unknown) => {
      if (e instanceof DOMException && e.name === "NotAllowedError") return null;
      throw e instanceof DOMException && e.name === "NotFoundError" ? new UserError(tr("未找到麦克风")) : e;
    });
    if (!stream) return null;
    try {
      if (signal.aborted) throw signal.reason;
      return recorded(stream, plugin, seconds, signal);
    } catch (e) {
      release(stream);
      throw e;
    }
  } finally {
    starting = false;
  }
}

const release = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

/** Keeps the screen on till `over`, where it can be: going dark by itself, a phone's would end the recording. */
async function keepOn(over: Promise<unknown>) {
  const lock = await navigator.wakeLock.request("screen");
  await over;
  await lock.release();
}

function recorded(stream: MediaStream, plugin: PluginId, seconds: number, signal: AbortSignal): Recorded {
  const [mimeType, ending] = FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type)) ?? FORMATS[1];
  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: RATE });
  const parts: Blob[] = [];
  let kept = true;
  const end = (keep: boolean) => {
    if (recorder.state === "inactive") return;
    kept = keep;
    recorder.stop();
  };
  const away = () => phoneApp && document.hidden && end(true);
  const gone = () => end(false);
  const now = new Date();
  const file = new Promise<File | null>((resolve) => {
    recorder.addEventListener("dataavailable", (e) => parts.push(e.data));
    // Once told to, or as the microphone goes, unplugged say.
    recorder.addEventListener("stop", () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", away);
      signal.removeEventListener("abort", gone);
      release(stream);
      turn(null);
      resolve(kept ? new File(parts, `${tr("录音")} ${isoDate(now)} ${isoTime(now).replace(":", ".")}.${ending}`, { type: mimeType.split(";")[0] }) : null);
    });
  });
  recorder.start();
  const timer = setTimeout(() => end(true), seconds * 1000);
  document.addEventListener("visibilitychange", away);
  signal.addEventListener("abort", gone);
  turn({ plugin, since: Date.now(), end });
  // eslint-disable-next-line no-restricted-syntax -- it records all the same, the battery low say: to the console (docs/web.md#出错)
  if (can.keepAwake) keepOn(file).catch((e: unknown) => console.warn("the screen not kept on while recording", e));
  return { file, end };
}
