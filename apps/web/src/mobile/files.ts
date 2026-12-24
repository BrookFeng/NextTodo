import type { Attachment } from "../api/types/Attachment";
import { NextTodo } from "../native";

/** How much of a file goes over the bridge at a time. */
const PIECE = 512 * 1024;

export const base64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",", 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(b);
  });

/** Files handed to the app go one at a time: two of the same, opened twice say, would be written
 * together. */
let handing = Promise.resolve();

/** Hands attachment `a`'s file to the app, a piece at a time, to open or save. */
export function writeAttachment(a: Pick<Attachment, "id" | "name">, file: Blob): Promise<void> {
  const done = handing.then(async () => {
    for (let at = 0; at === 0 || at < file.size; at += PIECE) {
      const data = await base64(file.slice(at, at + PIECE));
      await NextTodo.writeAttachment({ id: a.id, name: a.name, data, first: at === 0, last: at + PIECE >= file.size });
    }
  });
  // eslint-disable-next-line no-restricted-syntax -- the caller hears of the failure from `done`; the next goes on
  handing = done.catch(() => {});
  return done;
}
