// Data from before a field was added, as it is now: an older server's, which an app newer than it gets
// (docs/design/updates.md), and a copy an earlier version saved.

import type { Attachment } from "../api/types/Attachment";
import type { Change } from "../api/types/Change";
import type { Device } from "../api/types/Device";
import type { Effect } from "../api/types/Effect";
import type { Folder } from "../api/types/Folder";
import type { Share } from "../api/types/Share";
import { type Base, emptySnapshot } from "../domain/data";

/** A share from before members could only view: none could. */
export type OlderShare = Omit<Share, "viewers"> & Partial<Pick<Share, "viewers">>;

export const share = (s: OlderShare): Share => ({ ...s, viewers: s.viewers ?? [] });

/** An attachment from before one could be saved back from a computer: it has the file it was added with. */
export type OlderAttachment = Omit<Attachment, "file"> & Partial<Pick<Attachment, "file">>;

export const attachment = (a: OlderAttachment): Attachment => ({ ...a, file: a.file ?? a.id });

/** A device from before every app and browser said which it is and whether a phone or a computer: the
 * web and desktop apps on the list said whether they were the desktop app. As `Device`'s `Kept` in Rust. */
export type OlderDevice = Omit<Device, "app" | "kind"> & Partial<Pick<Device, "app" | "kind">> & { desktop?: boolean };

export function device({ desktop, ...d }: OlderDevice): Device {
  return { ...d, app: d.app ?? (desktop ? "desktop" : "browser"), kind: d.kind ?? "computer" };
}

/** A folder from before folders had descriptions: none. */
export type OlderFolder = Omit<Folder, "description"> & Partial<Pick<Folder, "description">>;

export const folder = (f: OlderFolder): Folder => ({ ...f, description: f.description ?? "" });

/** Lists of what came later, of which an older server or copy says nothing. */
type Later = "completions" | "ai_jobs" | "plugins" | "plugin_data" | "plugin_badges" | "plugin_marks" | "plugin_cards" | "reminder_handles" | "next_order";

/** A user's data from before some of it was kept. */
export type OlderBase = Omit<Base, Later | "folders" | "attachments" | "shares" | "devices"> &
  Partial<Pick<Base, Later>> & { folders: OlderFolder[]; attachments?: OlderAttachment[]; shares: OlderShare[]; devices?: OlderDevice[] };

/** What isn't said there is none of, but for the settings and the devices, which aren't known then. */
export const base = (s: OlderBase): Base => ({
  ...emptySnapshot(),
  prefs: undefined,
  ...s,
  folders: s.folders.map(folder),
  attachments: (s.attachments ?? []).map(attachment),
  shares: s.shares.map(share),
  devices: s.devices?.map(device),
});

export type OlderEffect =
  | Exclude<Effect, { kind: "folder" | "share" | "attachment" | "device" }>
  | ({ kind: "folder" } & Change<OlderFolder>)
  | ({ kind: "share" } & Change<OlderShare>)
  | ({ kind: "attachment" } & Change<OlderAttachment>)
  | ({ kind: "device" } & Change<OlderDevice>);

/** Changes as an older server sends them. */
export const effects = (list: OlderEffect[]): Effect[] =>
  list.map((e) =>
    e.kind === "folder"
      ? { ...e, before: e.before && folder(e.before), after: e.after && folder(e.after) }
      : e.kind === "share"
        ? { ...e, before: e.before && share(e.before), after: e.after && share(e.after) }
        : e.kind === "attachment"
          ? { ...e, before: e.before && attachment(e.before), after: e.after && attachment(e.after) }
          : e.kind === "device"
            ? { ...e, before: e.before && device(e.before), after: e.after && device(e.after) }
            : e,
  );
