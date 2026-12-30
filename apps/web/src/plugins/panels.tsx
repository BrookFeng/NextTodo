// NextTodo's panels and menus a plugin's frame opens and waits on (`nt.ui`).

import { Popover, Select as Choice } from "radix-ui";
import { useContext, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FolderId } from "../api/types/FolderId";
import { nextFive } from "../domain/dates";
import { useBack } from "../ui/back";
import { SelectMenu } from "../ui/controls";
import { RootContext } from "../ui/feedback";
import type { Rect } from "../ui/menu";
import { TimeMenu } from "../views/day-time";
import { type Look, LookDialog } from "../views/folder-look";
import { DatePicker, FolderPicker, TaskPicker } from "../views/pickers";
import type { Json } from "./api";

/** What a plugin's frame waits on, `done` told what the user gave, `null` when nothing. */
export type Panel =
  | { kind: "task" | "folder"; done(picked: string | null): void }
  | { kind: "date"; value?: string; done(picked: string | null): void }
  | { kind: "look"; name: string; look: Look; done(look: Look | null): void }
  | ({ kind: "choice" } & Choosing)
  | ({ kind: "time" } & Timing)
  | { kind: "dialog"; id: string; title: string; args?: Json; done(result: Json | null): void };

/** Opens the panel `make` gives of what tells its answer. One at a time: asked for another while one is open, `null` at once. */
export type AskPanel = <T>(make: (done: (answer: T | null) => void) => Panel) => Promise<T | null>;

/** What `nt.ui.choose` asked of frame `frame`, `done` told the choice. */
interface Choosing {
  items: [string, string][];
  value?: string;
  at: Rect;
  frame: HTMLIFrameElement;
  done(chosen: string | null): void;
}

/** What `nt.ui.pickTime` asked of frame `frame`: from `value`, "" for none, which it can come to if `optional`;
 * `done` told the time. */
interface Timing {
  value: string;
  optional: boolean;
  at: Rect;
  frame: HTMLIFrameElement;
  done(time: string | null): void;
}

/** The panel open, if any, and how to open one. */
export function usePanel(): [Panel | null, AskPanel] {
  const [panel, setPanel] = useState<Panel | null>(null);
  const waiting = useRef(false);
  const ask: AskPanel = (make) => {
    if (waiting.current) return Promise.resolve(null);
    waiting.current = true;
    return new Promise((resolve) =>
      setPanel(
        make((answer) => {
          waiting.current = false;
          setPanel(null);
          resolve(answer);
        }),
      ),
    );
  };
  return [panel, ask];
}

/** `panel`, but for a dialog of the plugin's; what is picked in one only as `reached` has the folders. */
export function PanelShown({ panel, reached }: { panel: Exclude<Panel, { kind: "dialog" }>; reached?: (f: FolderId | null) => boolean }) {
  switch (panel.kind) {
    case "task":
      return <TaskPicker only={reached && ((t) => reached(t.folder_id))} onPick={(t) => panel.done(t.id)} onClose={() => panel.done(null)} />;
    case "folder":
      return <FolderPicker mode="plugin" only={reached} onPick={panel.done} onClose={() => panel.done(null)} />;
    case "date":
      return <DatePicker value={panel.value} onPick={panel.done} onClose={() => panel.done(null)} />;
    case "look":
      return <LookDialog name={panel.name} look={panel.look} onSave={panel.done} onClose={() => panel.done(null)} />;
    case "choice":
      return <Choose {...panel} />;
    case "time":
      return <PickTime {...panel} />;
  }
}

/** NextTodo's dropdown, a `Select`'s menu, under `at` on the page; `value` ticked. What it hangs from is
 * in the app's outer element, out of any screen's transform, which `fixed` would be placed in. The choice is
 * told once the menu has closed and given the focus back to `frame`, for what opened it to take it again
 * then, not to have it taken away after. */
function Choose({ items, value, at, frame, done }: Choosing) {
  const root = useContext(RootContext);
  const [open, setOpen] = useState(true);
  const chosen = useRef<string | null>(null);
  useBack("dialog", open ? () => setOpen(false) : null);
  return (
    // Given a value always, for the choice to be told at once: left to itself, it is told later.
    <Choice.Root open={open} value={value ?? ""} onValueChange={(v) => (chosen.current = v)} onOpenChange={setOpen}>
      {createPortal(<Choice.Trigger className="choose-at" tabIndex={-1} aria-hidden style={{ left: at.x, top: at.y, width: at.width, height: at.height }} />, root ?? document.body)}
      <SelectMenu
        items={items}
        align="start"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          frame.focus();
          done(chosen.current);
        }}
      />
    </Choice.Root>
  );
}

/** NextTodo's time menu, as a task's “时间”, under `at` on the page, as `Choose` hangs its menu; the time told once the
 * menu has closed and given the focus back to `frame`, none if it is what it started from. */
function PickTime({ value, optional, at, frame, done }: Timing) {
  const root = useContext(RootContext);
  const [open, setOpen] = useState(true);
  const [time, setTime] = useState(value || nextFive(new Date()));
  return (
    <TimeMenu
      value={time}
      extra={value}
      optional={optional}
      open={open}
      onOpenChange={setOpen}
      onChange={setTime}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        frame.focus();
        done(time === value ? null : time);
      }}
    >
      {createPortal(<Popover.Anchor className="choose-at" aria-hidden style={{ left: at.x, top: at.y, width: at.width, height: at.height }} />, root ?? document.body)}
    </TimeMenu>
  );
}
