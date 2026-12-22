// The sync connection to the server inside the desktop app (docs/local.md#页面直连), which the app carries: not a
// WebSocket, as the web view may keep a page from this computer's addresses.

import { Channel } from "@tauri-apps/api/core";
import { invoke } from "../native";

let made = 0;

/** What `Socket` uses of a WebSocket. */
export class AppSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  private readonly id = ++made;
  /** The last thing asked of the app: each goes after the one before, as calls made at once may pass each other. */
  private last: Promise<void>;

  constructor() {
    const said = new Channel<string | null>((text) => (text === null ? this.onclose?.() : this.onmessage?.({ data: text })));
    this.last = invoke("open_sync", { id: this.id, said });
    this.last.then(
      () => this.onopen?.(),
      () => this.onclose?.(),
    );
  }

  send(text: string) {
    this.last = this.last.then(() => invoke("say_sync", { id: this.id, text }));
  }

  /** Heard of through `onclose`, as the app lets go of it. What the server said before that comes no more, as
   * with a WebSocket: the next connection has it, and may have more by then. */
  close() {
    this.onopen = this.onmessage = null;
    this.last = this.last.then(() => invoke("close_sync", { id: this.id }));
  }
}
