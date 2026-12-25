// The quick-add bar: adds tasks to a folder or hands content to AI organizing, with attachments if
// any. In the calendar, new tasks are due on the day picked, at its time if it has one.

import { ArrowUp, ChevronDown, ChevronUp, Link, Sparkles } from "lucide-react";
import { Dialog } from "radix-ui";
import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { v7 as uuidv7 } from "uuid";
import { useLocation, useSearchParams } from "wouter";
import { takeShared } from "../mobile/shared";
import { NextTodo } from "../native";
import { app, inCard } from "../api/http";
import { inPanel, inWidget } from "../desktop";
import type { AiJobId } from "../api/types/AiJobId";
import type { FolderId } from "../api/types/FolderId";
import type { MutationId } from "../api/types/MutationId";
import type { Op } from "../api/types/Op";
import type { TaskId } from "../api/types/TaskId";
import type { WeekStart } from "../api/types/WeekStart";
import type { TaskFields } from "../domain/apply";
import { newTaskKeys } from "../domain/keys";
import { aiReady, aiSetUp, setAiMode, useAiMode, useAiVision } from "../ai";
import { day, daysAway, formatDay, formatDue, localTime } from "../domain/dates";
import { folderIn, takeFolder } from "../domain/at-folder";
import { tagsIn } from "../domain/tags";
import { type Span, appended, blank, checkDescription, checkJobText, checkTitle, cutTitle, linesIn, oneLine, tooLongTitle, without } from "../domain/text";
import { findDue } from "../domain/when";
import { type Board, before, nowOf } from "../domain/board";
import { useBuiltIn, useCommit, useConnection, useSession, useUndo, useView, useWeekStart } from "../session";
import { type PagedFilter, addingFor, narrowsFolders, useFilter, useListedBy } from "../next-filter";
import { useBarFolded } from "../prefs";
import { useDesktopLook } from "../widget";
import type { Slot } from "../domain/timegrid";
import { dueWithDefaults, jobReminders } from "../remind-settings";
import { type Dropped, addOps, draggingFiles, dropped, filesPasted, isPicture, plan, seesAny, unseen } from "../attach";
import { type Setting, type Staged, draft, keepDraft, keepSetting, keepStaged, onDrafts, quickAddPlace, setting, stagedFiles } from "../sync/drafts";
import { dropFiles } from "../sync/files";
import { useBack } from "../ui/back";
import { RootContext, Tip, forUser, useFeedback, useFloor } from "../ui/feedback";
import { focusAtEnd } from "../ui/focus";
import { useNow } from "../ui/hooks";
import { Clock, Icon, Paperclip, Plus } from "../ui/icons";
import { composing, isSendKey, useEnterSends } from "../ui/keys";
import { useLeave } from "../ui/leave";
import { type AddsOn, addedTo, fixedAddTo, pickAddIn, pickAddTo, useAddIn, useAddTo } from "./add-to";
import { ChooseFiles, StagedFiles, useKeepFiles, useLinkDropped } from "./attachments";
import { takeAgreed } from "./clipboard-offers";
import { DatesEditor, type DatesTab } from "./due";
import { FolderGlyph, besideGlyph } from "./folder-look";
import { drawDownTo } from "./lists";
import { useMarking } from "./marks";
import { assignable } from "./share";
import { type Chip, NewTaskPage, SetChips } from "./new-task";
import { settingsUrl } from "./nav";
import { FolderPicker } from "./pickers";
import { useCompletion } from "./completion";
import { tr } from "../i18n";

/** What the bar sent: a task, `long` when its text was too long for a title and went into its description
 * whole, or the first of `count`, one a line; or an AI job. */
export type Sent = { changes: MutationId[] } & ({ task: TaskId; into: FolderId | null; long: boolean; count?: number; job?: never } | { job: AiJobId; task?: never });

/** Till this hour, 明天 may be meant for the day that has begun (docs/design/dates.md#写在标题里的时间). */
const EARLY = 4;

/** Puts what another app shared (`takeShared`), or on the desktop what the user agreed to add from the
 * clipboard (docs/desktop.md#剪贴板里的事项), into the add box at `place`: the text after what it has, and
 * the files staged. Such text goes to AI organizing where it is on (`aiOn`) and set up, being a passage or
 * a screenshot more often than a title. */
export async function takeSharedInto(user: string, place: string, aiOn: boolean, keepFiles: ReturnType<typeof useKeepFiles>, snack: (text: string) => void) {
  const { text, files, errors } = app === "desktop" ? { text: takeAgreed(), files: [], errors: [] } : await takeShared();
  for (const e of errors) snack(e);
  if (!text && !files.length) return;
  const ai = aiOn && (await aiSetUp(user));
  await setAiMode(ai);
  if (text) keepDraft(user, place, [draft(user, place), ai ? text : oneLine(text)].filter(Boolean).join(ai ? "\n" : " "));
  const kept = await keepFiles(plan(files, stagedFiles(user, place).map((f) => f.name), snack));
  if (kept.length) keepStaged(user, place, [...stagedFiles(user, place), ...kept]);
}

/** Task `id`'s row or block, out of sight on the page, above the list's top or `under` the bar floating
 * over it: scrolled into the middle and flashed. */
function bringIn(id: TaskId, under: HTMLElement | null, flash: (ids: TaskId[]) => void) {
  drawDownTo(id);
  const el = document.querySelector(`[data-task="${id}"]`);
  if (!el) return;
  const box = el.getBoundingClientRect();
  let [top, bottom] = [0, innerHeight];
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
    const seen = p.getBoundingClientRect();
    [top, bottom] = [Math.max(top, seen.top), Math.min(bottom, seen.bottom)];
    break;
  }
  if (under) bottom = Math.min(bottom, under.getBoundingClientRect().top);
  if (box.top >= top && box.bottom <= bottom) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  flash([id]);
}

/** What `text` has in it besides the title: a folder, tags, and when it is due, unless written as one of `plain`. */
function readIn(board: Board, text: string, now: Date, weekStart: WeekStart, plain?: string[]) {
  const named = folderIn(text, board);
  // Not one in the folder's name.
  const tagged = tagsIn(text).filter((s) => !named || s.to <= named.from || s.from >= named.to);
  return { named, tagged, written: findDue(text, nowOf(now), weekStart, plain, [...tagged, ...(named ? [named] : [])]) };
}

/** The title `text` makes, on a line, with what `readIn` found taken out, each unless that would leave none: as found in the
 * text as it is, for what is added to be what was marked. With which of it was: `tagged`, the tags were. */
function titleIn(text: string, { named, tagged, written }: Partial<ReturnType<typeof readIn>>) {
  const cut = (spans: Span[]) => [...spans].sort((a, b) => a.from - b.from).reduceRight(without, text).trim();
  const time = written && !blank(without(text, written)) ? [written] : [];
  const folder = named && cut([...time, named]) ? named : undefined;
  const filed = folder ? [...time, folder] : time;
  const left = cut([...filed, ...(tagged ?? [])]);
  // On a line, as pasted text is put; lines kept from AI adding too.
  return { title: oneLine(left || cut(filed)), folder: folder?.folder, dated: time.length > 0, tags: left ? (tagged ?? []).map((s) => s.tag) : [] };
}

/** `text` with what is written at `spans` marked, behind the field showing it. */
function Marked({ text, spans, scroller }: { text: string; spans: Span[]; scroller: React.Ref<HTMLDivElement> }) {
  const pieces: React.ReactNode[] = [];
  let at = 0;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    if (s.from < at) continue;
    pieces.push(text.slice(at, s.from), <mark key={s.from}>{text.slice(s.from, s.to)}</mark>);
    at = s.to;
  }
  pieces.push(text.slice(at));
  return (
    <div ref={scroller} className="qa-marks" aria-hidden>
      {pieces}
    </div>
  );
}

/** Where a computer's page has the + its quick add bar folds into, `null` until it is drawn; none, as on a phone, the +
 * floats where the bar comes. */
export const AddSlotContext = createContext<HTMLElement | null | undefined>(undefined);

/** Whether the quick add bar, `inCalendar` or on another page, is folded into a +: as set for this device
 * (docs/ui.md#收起快速添加栏), or for the desktop's widgets in theirs; never in the menu bar's panel or the quick add card,
 * there to add with. */
function useFolds(inCalendar: boolean): boolean {
  const [folded] = useBarFolded();
  const look = useDesktopLook();
  if (inWidget) return !look.quickAdd;
  return !inPanel && !inCard && (folded === "everywhere" || (folded === "calendar" && inCalendar));
}

/** What is dragged in anywhere on the page but on the details, which take it for their task, for `take`
 * as it is dropped; while files are dragged there, `on`. None while `off`. */
function useDropAnywhere(take: (d: Dropped) => void, off: boolean) {
  const [on, setOn] = useState(false);
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  });
  useEffect(() => {
    if (off) return;
    const ours = (e: DragEvent) => draggingFiles(e) && !(e.target instanceof Element && e.target.closest(".detail"));
    // Entering an element leaves the one before; out of the page once as many as went in are left.
    let depth = 0;
    const enter = (e: DragEvent) => draggingFiles(e) && depth++;
    const leave = (e: DragEvent) => draggingFiles(e) && --depth === 0 && setOn(false);
    const over = (e: DragEvent) => {
      setOn(ours(e));
      if (ours(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOn(false);
      if (!ours(e)) return;
      e.preventDefault();
      latest.current(dropped(e.dataTransfer));
    };
    document.addEventListener("dragenter", enter);
    document.addEventListener("dragleave", leave);
    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragenter", enter);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", drop);
      setOn(false);
    };
  }, [off]);
  return on;
}

/** Adds tasks by typing, or, switched to AI organizing with ✦, has AI organize what is written into
 * tasks; that text can be expanded to write at length. Files pasted or dropped in go with what is
 * added. In a folder (`null` for the root) it adds there, or to a folder in it picked beside it; elsewhere to any
 * folder picked, both as `add-to.ts` keeps it, and what is added is as the page's filter picks, for it to show there:
 * “接下来”'s, or that of the page `of` a filter. In the calendar, `on` the day picked there, a task is due that day, with the
 * defaults for a due date; AI organizing there also receives the day and time if picked. Hidden by
 * `hide`, it keeps what it has, the folder picked and the files still being saved; and so it does folded into a +
 * (`useFolds`), which it comes out of once pressed or asked for, until a press or focus elsewhere in the page.
 * `onSent` hears of what each add sent. `at` a time picked on the day, it is due then, or a stretch, which is its span;
 * the field takes the focus each time `writing` counts up while it is not hidden. A task added due on another day than
 * `on` turns the calendar to it, by `onDay`. */
export function QuickAdd({
  folder,
  of,
  on,
  at = null,
  writing = 0,
  hide = false,
  floats = false,
  onSent,
  onDay,
}: {
  folder?: FolderId | null;
  of?: PagedFilter;
  on?: string;
  onDay?: (date: string) => void;
  /** On a phone's page, over its bottom: the snackbar keeps above it. */
  floats?: boolean;
  at?: Slot | null;
  writing?: number;
  hide?: boolean;
  onSent?: (sent: Sent) => void;
}) {
  const { board } = useView();
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  const { user } = useSession();
  const place = quickAddPlace(folder, on, of?.page);
  const [title, setTitle] = useState(() => draft(user.id, place));
  // What is set for the task besides its title (docs/ui.md#其他), kept with the text.
  const [set, setSet] = useState(() => setting(user.id, place));
  const keepSet = (s: Setting) => setSet(keepSetting(user.id, place, s));
  const [staged, setStaged] = useState(() => stagedFiles(user.id, place));
  const stage = (files: Staged[]) => {
    setStaged(files);
    keepStaged(user.id, place, files);
  };
  // An AI job turned down comes back here, also from another tab; the box of another tab is kept too.
  useEffect(
    () =>
      onDrafts(() => {
        setTitle(draft(user.id, place));
        setStaged(stagedFiles(user.id, place));
        setSet(setting(user.id, place));
      }),
    [user.id, place],
  );
  const keepFiles = useKeepFiles();
  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    const kept = await keepFiles(plan(files, staged.map((f) => f.name), snack));
    // As they are now: more may have come meanwhile. None once signed out, when the drafts are gone.
    if (kept.length) stage([...stagedFiles(user.id, place), ...kept]);
  };
  const unstage = (f: Staged) => {
    stage(staged.filter((s) => s.id !== f.id));
    void dropFiles(user.id, [f.id]);
  };
  /** What pasting files does in the box's text. */
  const files = {
    onPaste: (e: React.ClipboardEvent) => {
      const list = filesPasted(e.clipboardData);
      if (!list.length) return;
      e.preventDefault();
      void addFiles(list);
    },
  };
  // Folders dropped in are linked in the description (docs/ui/attachments.md), as it is kept by then;
  // not for AI organizing, which reads the text and the files.
  const linkDropped = useLinkDropped();
  const takeDropped = ({ files, folders }: Dropped) => {
    void addFiles(files);
    if (ai && folders.length) return snack(tr("文件夹不能作为附件"));
    linkDropped(folders, (links) => {
      const s = setting(user.id, place);
      const c = appended(s.description ?? "", links);
      if (!c.ok) return snack(c.error);
      keepSet({ ...s, description: c.value });
      snack(tr("已在描述中添加链接"));
    });
  };
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const asked = params.has("add");
  // A calendar link's view and day, which the calendar takes first, leaving `add`.
  const linking = params.has("view");
  // Folded into its +, it is out once called: by the +, files dropped in, a time tapped in the calendar (`writing`), or
  // from elsewhere (`?add`).
  const folds = useFolds(on !== undefined);
  const [out, setOut] = useState(false);
  const [called, setCalled] = useState(0);
  const call = () => setCalled((n) => n + 1);
  const calls = writing + called;
  // Not for taps before it was shown, as when the panel comes back to the calendar.
  const [heard, setHeard] = useState(calls);
  if (calls !== heard) {
    setHeard(calls);
    setOut(true);
  }
  if (folds && !out && asked && !linking) setOut(true);
  // Set to fold meanwhile, from another window say, it folds: called before, it was only written in.
  const [folding, setFolding] = useState(folds);
  if (folds !== folding) {
    setFolding(folds);
    setOut(false);
  }
  const dropping = useDropAnywhere((d) => {
    takeDropped(d);
    if (folds) call();
  }, hide);
  // Out as well while files are dragged over the page, to say where they go.
  const folded = folds && !out && !dropping;
  const gone = hide || folded;
  /** Whether the files staged can go; one the server turned down has to be taken out first. */
  const canSend = () => {
    const refused = staged.find((f) => f.error);
    if (refused) snack(tr("“{{name}}”上传失败，请移除后再提交", { name: refused.name }));
    return !refused;
  };
  // The device remembers the mode last used.
  const [aiMode, aiOn] = [useAiMode(), useBuiltIn("ai")];
  const ai = aiMode && aiOn;
  const now = useNow();
  const weekStart = useWeekStart();
  // AI organizing reads the time itself (docs/design/dates.md#写在标题里的时间).
  const found = ai ? undefined : readIn(board, title, now, weekStart, set.plain);
  const { named, tagged = [] } = found ?? {};
  // Not once the due is set or cleared in its panel, which it then goes by.
  const written = set.due === undefined ? found?.written : null;
  // Up past midnight, the day meant by 明天 may be the one that has begun: asked, unless that time of it is gone.
  const early = !!written?.tomorrow && now.getHours() < EARLY && !(written.time && !before(nowOf(now), board.now.today, written.starts ?? written.time));
  const due = written ? { ...dueWithDefaults(board, early && set.today ? board.now.today : written.date, written.time, written.starts), ...(written.repeat && { repeat: written.repeat }) } : (set.due ?? undefined);
  // The calendar's, the panel's agenda too, apart from “接下来”'s.
  const inCalendar = on !== undefined;
  const page: AddsOn = inCalendar ? "calendar" : (of ?? "next");
  const [listed, shown] = [useListedBy(board, of), useFilter(board, "calendar")];
  const filter = inCalendar ? shown : listed;
  // What it starts from for a task added to show (docs/ui/next.md#接下来的筛选): not in a folder, whose list has no filter,
  // nor in the quick add card, which shows none.
  const fits = folder === undefined && !inCard ? addingFor(filter, board.now.today) : {};
  // The day a task added is due when nothing else is set.
  const dueOn = on ?? fits.day;
  // As it is to be added, that day's: what the new task page and the dates dialog show.
  const dueAdded = set.due === null ? undefined : (due ?? (dueOn !== undefined ? dueWithDefaults(board, dueOn, at?.time, at?.from) : undefined));
  const marks: Span[] = [...(written ? [written] : []), ...tagged, ...(named ? [named] : [])];
  // Pasted, or written for AI organizing, on several lines, and nothing else set: a task each, if so chosen.
  const lines = !ai && !staged.length && Object.entries(set).every(([k, v]) => ["lines", "plain", "into"].includes(k) || v === undefined) ? (set.lines ?? linesIn(title)) : null;
  const [dating, setDating] = useState<DatesTab | null>(null);
  const [full, setFull] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const { flash, viewingAdded } = useMarking();
  const [enterSends] = useEnterSends();
  const online = useConnection() === "online";
  const vision = useAiVision(user.id, online && ai && staged.some((f) => isPicture(f.type)));
  const hidden = ai && vision !== undefined ? unseen(staged, vision) : undefined;
  const toVision = ai && vision === false ? () => navigate(settingsUrl("ai")) : undefined;
  // Pictures the model sees say it all: AI organizing needs no text with them (docs/ai.md#附件).
  const empty = blank(title) && !(ai && vision !== undefined && seesAny(staged, vision));
  // Under a filter by tags, written in to start with (docs/design/tags.md#加标签).
  const prefill = (fits.tags ?? []).map((g) => `#${g} `).join("");
  const edit = (text: string, pasted?: string[] | null) => {
    setTitle(text);
    keepDraft(user.id, place, text);
    // Times left as words, and a due cleared, are about the text then: deleted and written again, a time is read
    // again, rather than the box going on ignoring it unseen.
    const cleared = text === "" || text === prefill;
    const plain = cleared ? [] : (set.plain ?? []).filter((w) => text.includes(w));
    const due = cleared && set.due === null && !set.due_after ? undefined : set.due;
    const today = set.today && !cleared;
    const lines = pasted ?? undefined;
    if (plain.length !== (set.plain?.length ?? 0) || due !== set.due || today !== set.today || lines !== set.lines) keepSet({ ...set, plain, due, today, lines });
  };
  const [picking, setPicking] = useState(false);
  const [tall, setTall] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Until one is picked or fixed, the first folder the page's filter lists, so that a new task shows there.
  const target = useAddTo(board, page, narrowsFolders(filter) ? board.folderTree().find((f) => filter.folders.includes(f) && board.editable(f)) : undefined);
  // In a folder, itself and those in it to add to; in the quick add card, opened from a widget showing one, any.
  const inside = folder === undefined ? [] : board.folderTree().filter((f) => (inCard || board.inSubtree(f, folder)) && board.editable(f));
  const last = useAddIn(board, folder);
  const within = set.into !== undefined ? set.into : last;
  const into = folder === undefined ? (target ?? null) : within !== undefined && inside.includes(within) ? within : folder;
  const pickInto = (f: FolderId | null) => {
    if (folder === undefined) return pickAddTo(user.id, page, f);
    // Once only while a folder is fixed, and for one not in this one, from the quick add card.
    const kept = fixedAddTo(board) === undefined && board.inSubtree(f, folder);
    if (kept) pickAddIn(user.id, folder, f);
    keepSet({ ...set, into: kept || f === folder ? undefined : f });
  };
  // Where it goes: the folder written in it, unless that is all there is.
  const goes = named && !blank(without(title, named)) ? named.folder : into;
  const away = on && daysAway(on, new Date());
  const when = on
    ? `${formatDay(day(on).getTime(), new Date())}${at ? ` ${at.from ? `${at.from}–` : ""}${at.time}` : ""}${away ? ` · ${away}` : ""}`
    : dueOn && formatDue({ date: dueOn }, new Date());
  const area = useRef<HTMLTextAreaElement>(null);
  const focus = () => area.current?.focus();
  const took = useRef(calls);
  useEffect(() => {
    if (calls === took.current) return;
    took.current = calls;
    area.current?.focus();
  }, [calls]);
  const form = useRef<HTMLFormElement>(null);
  // WebKit leaves the focus in a field hidden under it, where it would still count as typed in.
  useEffect(() => {
    if (gone && form.current!.contains(document.activeElement)) area.current!.blur();
  }, [gone]);
  useFloor(form, floats);
  const completion = useCompletion(area, title, edit);
  // Narrower than this, the buttons beside the field would leave it a few characters: they go below
  // it, and only while it is in use.
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = form.current!;
    const measure = () => setNarrow(el.clientWidth < 480);
    // Before the first paint too: the observer's first word comes a frame late, and the buttons would
    // flash as each page opens.
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, []);
  // In use from when the focus comes in. With nothing in it, until a tap, or the focus, goes elsewhere in
  // the page (not to a menu or a dialog the bar opened; away from the page, to choose a file say, does
  // not count), or the keyboard goes down: then the field loses the focus too, so that on a phone the
  // keyboard and the buttons come and go together. With something in it, the buttons stay anyway. Not
  // in use on the tap itself: the buttons coming in would move the field from under the finger, and
  // the tap, landing beside it, send the keyboard down.
  const [active, setActive] = useState(false);
  const idle = (title === "" || title === prefill) && !staged.length && Object.entries(set).every(([k, v]) => k === "plain" || v === null);
  // The quick add card is in use whenever it is up.
  const layered = narrow || inCard;
  const shuts = narrow && !inCard;
  const shut = shuts && !active && idle;
  /** Back into its +, what is in it kept. */
  const fold = () => (setOut(false), setActive(false));
  useBack("panel", folds && out && !hide ? fold : null);
  const plus = useRef<HTMLButtonElement>(null);
  const slot = useContext(AddSlotContext);
  const unfolder = folded && !hide && (
    <Tip label={idle ? tr("添加事项") : tr("添加事项，有未添加的内容")}>
      {/* At once, for iOS to bring up the keyboard as for a tap on the field. */}
      <button ref={plus} type="button" className={slot === undefined ? "fab plus" : "icon-btn plus"} onClick={() => flushSync(call)}>
        <Icon of={Plus} size={slot === undefined ? 26 : undefined} />
        {!idle && <span className="plus-dot" />}
      </button>
    </Tip>
  );
  const leave = useEffectEvent(() => {
    if (!idle) return;
    if (title) edit("");
    setActive(false);
    area.current!.blur();
  });
  const left = useEffectEvent(() => {
    setOut(false);
    if (folds) setActive(false);
    leave();
  });
  useEffect(() => {
    if (!active) return;
    const outside = (e: Event) =>
      e.target instanceof Element && !form.current!.contains(e.target) && !e.target.closest('[role="menu"], [role="dialog"], [role="listbox"]');
    // A press elsewhere folds the buttons once it is over, not as it starts: they would move what is
    // under the pointer, and the click would land beside it. The focus going to what was pressed is part
    // of the press. `null` while nothing is pressed.
    let elsewhere: boolean | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = (e: Event) => void (elsewhere = outside(e));
    // Over with its click, or as a touch turns into scrolling; a mouse's once let go, after its click if
    // any: none comes on a disabled button, nor for the right button in WebKit before Safari 18.2.
    const over = () => {
      if (elsewhere) left();
      elsewhere = null;
    };
    const up = (e: PointerEvent) => void (e.pointerType === "mouse" && (timer = setTimeout(over)));
    // A touch let go with no click, as a drag ends, left the focus where it was.
    const typed = () => void (elsewhere = null);
    // A press elsewhere that gives the field the focus, as one on the time grid does, doesn't leave it.
    const focused = (e: Event) => (outside(e) ? elsewhere === null && left() : (elsewhere = null));
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
    addEventListener("click", over, true);
    addEventListener("pointercancel", over, true);
    addEventListener("keydown", typed, true);
    addEventListener("focusin", focused, true);
    return () => {
      clearTimeout(timer);
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("click", over, true);
      removeEventListener("pointercancel", over, true);
      removeEventListener("keydown", typed, true);
      removeEventListener("focusin", focused, true);
    };
  }, [active]);
  // The keyboard gone down, where the buttons fold: the page has back the height it had as the field
  // took the focus, after the keyboard took some of it. Turned meanwhile, it can't tell, and leaves it.
  const lowered = useEffectEvent(() => idle && left());
  useEffect(() => {
    if (!active || !shuts) return;
    const view = visualViewport!;
    const { width, height } = view;
    let up = false;
    const resized = () => {
      if (view.width !== width) return view.removeEventListener("resize", resized);
      if (view.height < height - 100) up = true;
      else if (up && document.activeElement === area.current) lowered();
    };
    view.addEventListener("resize", resized);
    return () => view.removeEventListener("resize", resized);
  }, [active, shuts]);
  // Android's quick add card opens with `?add` to type a new task straight away, and so does the
  // desktop app's panel each time it opens: on Android with the keyboard up, which focusing alone does
  // not bring. The HarmonyOS app opens what is next with `?add&shared` to take what another app shared
  // (docs/harmonyos.md#分享到-nexttodo), and the desktop app's main window to take the clipboard's text
  // (docs/desktop.md#剪贴板里的事项).
  const sharing = params.has("shared");
  const take = useEffectEvent(() =>
    takeSharedInto(user.id, place, aiOn, keepFiles, snack)
      .then(() => {
        setTitle(draft(user.id, place));
        setStaged(stagedFiles(user.id, place));
      })
      .catch((e: unknown) => snack(forUser(tr("读取分享的内容"), e))),
  );
  useEffect(() => {
    // Hidden in the calendar's year, it waits for the view a link asks for.
    if (!asked || hide || linking) return;
    // To go on with a draft.
    focusAtEnd(area.current!);
    if (app === "android") void NextTodo.showKeyboard();
    if (sharing) void take();
    navigate(location, { replace: true });
  }, [asked, sharing, hide, linking, location, navigate]);
  // As tall as the text, up to the height the style allows, and then it scrolls; past three lines
  // AI organizing's can be expanded. Again when its width changes, as on turning the phone, which
  // moves where the lines break.
  useLayoutEffect(() => {
    const el = area.current!;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
      const style = getComputedStyle(el);
      setTall((el.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight) > 3);
    };
    fit();
    let width = el.clientWidth;
    const resized = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    resized.observe(el);
    return () => resized.disconnect();
  }, [title]);

  // Back to the text at once, as the new task page or the editor goes: in the same task, a phone's
  // keyboard stays up.
  const closeTo = (close: (open: false) => void) => {
    flushSync(() => close(false));
    // Gone with it when the Android quick add card, having added, says it is saving instead.
    if (area.current) focusAtEnd(area.current);
  };

  const switchMode = async () => {
    if (!ai && !(await aiReady(user.id))) {
      snack(tr("请先选择 AI 整理使用的模型"));
      return navigate(settingsUrl("ai"));
    }
    await setAiMode(!ai);
    requestAnimationFrame(focus);
  };

  /** Hands the text to AI organizing, with the files staged, in one change: the job starts once they
   * are uploaded. Whether it went. */
  const organize = () => {
    // To the folder written in it, unless that is all there is.
    const [rest, named] = takeFolder(title, board);
    const taken = rest !== "" && named !== undefined;
    const to = taken ? named : into;
    const c = checkJobText(taken ? rest : title);
    if (!c.ok) {
      snack(c.error);
      return false;
    }
    if (!canSend()) return false;
    const id = uuidv7();
    const reminders = jobReminders(board);
    const op: Op = {
      op: "ai_job.create",
      id,
      text: c.value,
      local_time: localTime(new Date()),
      ...(to && { folder_id: to }),
      ...(reminders && { reminders }),
      ...(dueOn && { day: dueOn, ...(at && { time: at.time, ...(at.from && { from_time: at.from }) }) }),
    };
    const made = commit([op, ...addOps(staged, { job_id: id })]);
    if (!made) return false;
    edit(prefill);
    stage([]);
    keepSet({});
    if (folder === undefined) addedTo(board, page, into);
    if (on !== undefined && at?.from) onDay?.(on);
    snack(tr("已交给 AI 添加"));
    onSent?.({ changes: [made.id], job: id });
    return true;
  };

  /** The dates and reminders as their dialog, their chips' menus and the new task page's row of reminders set them:
   * the due written in the text goes from it, should they set the due. */
  const fixDates = (f: TaskFields) => {
    if (written && (f.due !== undefined || f.due_after)) edit(without(title, written));
    keepSet({
      ...set,
      ...(f.due !== undefined && { due: f.due, due_after: undefined }),
      ...(f.due_after && { due: null, due_after: f.due_after }),
      ...(f.start !== undefined && { start: f.start ?? undefined, ...(f.start === null && { start_time: undefined, start_reminders: undefined }) }),
      ...(f.start_time !== undefined && { start_time: f.start_time ?? undefined }),
      ...(f.start_reminders && { start_reminders: f.start_reminders }),
      ...(f.remind_at && { remind_at: f.remind_at }),
    });
  };
  // The reminders on the side they go by, the due's first; those at set times only, with the others on the new task page.
  const openChip = (c: Chip) =>
    c === "due" || c === "start" ? setDating(c) : c === "reminders" && (due || set.due_after || set.start) ? setDating(due || set.due_after ? "due" : "start") : setFull(true);
  const clearChip = (c: Chip) => {
    if (c === "due") {
      // Written in the text, it stays there, as words; set in the panel, the task has none.
      return keepSet(written ? { ...set, plain: [...(set.plain ?? []), title.slice(written.from, written.to)] } : { ...set, due: null, due_after: undefined });
    }
    if (c === "reminders") {
      if (written) edit(without(title, written));
      const from = due?.from && { from: { date: due.from.date, ...(due.from.time && { time: due.from.time }) } };
      const bare = due && { date: due.date, ...(due.time && { time: due.time }), ...(due.repeat && { repeat: due.repeat }), ...from };
      const after = set.due_after && { days: set.due_after.days, ...(set.due_after.time && { time: set.due_after.time }) };
      return keepSet({ ...set, due: bare ?? set.due, due_after: after, start_reminders: undefined, remind_at: undefined });
    }
    keepSet({ ...set, [c]: undefined, ...(c === "start" && { start_time: undefined, start_reminders: undefined }), ...(c === "before" && { made: undefined }) });
  };
  // A tap into the time recognized leaves it as words, in this draft.
  const tapped = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const { selectionStart: a, selectionEnd: b } = e.currentTarget;
    if (written && a === b && a > written.from && a < written.to) keepSet({ ...set, plain: [...(set.plain ?? []), title.slice(written.from, written.to)] });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (empty) return;
    if (ai) return void organize();
    add();
  };

  /** The title and the description a task takes of `text`. Of a passage, shared or pasted say, its beginning is the title, and all
   * of it as written, `whole`, goes in the description before `described`, as AI organizing adds one as written
   * (docs/ui.md#其他). None where the server would turn them down, which is said. */
  const worded = (text: string, whole: string, described = "") => {
    const long = tooLongTitle(text);
    const title = checkTitle(long ? cutTitle(text) : text);
    const description = checkDescription([long ? whole.trimEnd() : "", described].filter(Boolean).join("\n\n"));
    if (title.ok && description.ok) return { title: title.value, description: description.value, long };
    for (const c of [title, description]) if (!c.ok) return void snack(c.error);
  };

  /** Adds each of `lines` as a task, as it would be written by itself; `chained`, each waiting for the one before. */
  const split = (lines: string[], chained: boolean) => {
    const tasks = lines.flatMap((line) => {
      const read = readIn(board, line, now, weekStart, set.plain);
      const { title, folder, dated, tags } = titleIn(line, read);
      const words = worded(title, line);
      if (!words) return [];
      const w = dated ? read.written! : dueOn !== undefined ? { date: dueOn, time: at?.time, starts: at?.from } : null;
      const due = w && { ...dueWithDefaults(board, w.date, w.time, w.starts), ...("repeat" in w && { repeat: w.repeat }) };
      return { ...words, id: uuidv7(), to: folder ?? into, due, tags: [...new Set([...(fits.tags ?? []), ...tags])] };
    });
    if (tasks.length < lines.length) return;
    const keys = new Map([...new Set(tasks.map((t) => t.to))].flatMap((to) => {
      const inIt = tasks.filter((t) => t.to === to);
      return newTaskKeys(board, to, inIt.length).map((key, i): [TaskId, string] => [inIt[i].id, key]);
    }));
    const ops = tasks.map((t): Op => ({
      op: "task.create",
      id: t.id,
      title: t.title,
      sort_key: keys.get(t.id)!,
      ...(t.to && { folder_id: t.to }),
      ...(t.due && { due: t.due }),
      ...(fits.starred && { starred: true }),
      ...(t.tags.length > 0 && { tags: t.tags }),
      ...(t.description && { description: t.description }),
    }));
    // Not from one's own tasks to those of a folder shared, nor between two of those.
    const links = chained ? tasks.slice(1).flatMap((t, i): Op[] => (board.sharedRoot(t.to) === board.sharedRoot(tasks[i].to) ? [{ op: "dep.add", before: tasks[i].id, after: t.id }] : [])) : [];
    const sent = commit([...ops, ...links]);
    if (!sent) return;
    edit(prefill);
    if (folder === undefined) addedTo(board, page, into);
    snack({
      text: links.length ? tr("已添加 {{count}} 项并串联", { count: tasks.length }) : tr("已添加 {{count}} 项", { count: tasks.length }),
      more: viewingAdded(
        sent.id,
        tasks.map((t) => t.id),
      ),
      action: tr("撤销"),
      onAction: () => undo(sent.id),
    });
    const [first] = tasks;
    onSent?.({ changes: [sent.id], task: first.id, into: first.to, long: false, count: tasks.length });
    if (on !== undefined && at?.from) onDay?.(on);
    requestAnimationFrame(() => bringIn(first.id, floats ? form.current : null, flash));
  };

  /** Adds the task as written and set. Whether it was. */
  const add = () => {
    const read = titleIn(title, { named, tagged, written });
    const to = read.folder ?? into;
    const words = worded(read.title, title, set.description);
    if (!words || !canSend()) return false;
    const id = uuidv7();
    // None when cleared in the panel; the page's day when not set.
    const given = read.dated ? due : set.due;
    const root = board.sharedRoot(to);
    const tags = [...new Set([...(set.tags ?? []), ...read.tags])];
    // In order among the tasks new in its folder: those made on the new task page, then this one.
    const fresh = [...(set.made ?? []), { id, folder: to }];
    const key = (n: TaskId, folder: FolderId | null) => {
      const same = fresh.filter((f) => f.folder === folder);
      return newTaskKeys(board, folder, same.length)[same.findIndex((f) => f.id === n)];
    };
    const made = (set.made ?? []).map((m): Op => ({ op: "task.create", id: m.id, title: m.title, sort_key: key(m.id, m.folder), ...(m.folder && { folder_id: m.folder }) }));
    const op: Op = {
      op: "task.create",
      id,
      title: words.title,
      sort_key: key(id, to),
      ...(to && { folder_id: to }),
      ...(set.due_after ? { due_after: set.due_after } : given ? { due: given } : given === undefined && dueOn && { due: dueWithDefaults(board, dueOn, at?.time, at?.from) }),
      ...(fits.starred && { starred: true }),
      ...(tags.length > 0 && { tags }),
      ...(words.description && { description: words.description }),
      ...(set.start && { start: set.start, ...(set.start_time && { start_time: set.start_time }) }),
      ...(set.start && set.start_reminders?.length && { start_reminders: set.start_reminders }),
      ...(set.remind_at?.length && { remind_at: set.remind_at }),
      // As a task moved there: those who can be assigned it there, and after those it can be linked to.
      ...(root && set.assignees?.length && { assignees: set.assignees.filter((u) => assignable(board, root).includes(u)) }),
    };
    // After those still there: one deleted meanwhile, elsewhere say, is not waited for.
    const after = (set.before ?? []).flatMap((b): Op[] => {
      const there = board.task(b);
      const at = there ? there.folder_id : set.made?.find((m) => m.id === b)?.folder;
      return at !== undefined && board.sharedRoot(at) === root ? [{ op: "dep.add", before: b, after: id }] : [];
    });
    const sent = commit([...made, op, ...after]);
    if (!sent) return false;
    const changes = [sent.id];
    // Each file in a change of its own: one the server turns down leaves the task and the others.
    for (const f of staged) {
      const added = commit(addOps([f], { task_id: id }));
      if (added) changes.push(added.id);
    }
    edit(prefill);
    stage([]);
    keepSet({});
    if (folder === undefined) addedTo(board, page, into);
    const here = folder === undefined ? into : folder;
    // Undone, the files added to it go with it.
    snack({
      text: words.long
        ? to === here
          ? tr("已添加，标题过长，全文已放进描述")
          : tr("已添加到“{{folder}}”，全文已放进描述", { folder: board.folderName(to) })
        : to === here
          ? tr("已添加“{{value}}”", { value: words.title })
          : tr("已添加到“{{folder}}”", { folder: board.folderName(to) }),
      more: viewingAdded(sent.id, [id]),
      action: tr("撤销"),
      onAction: () => undo(sent.id),
    });
    onSent?.({ changes, task: id, into: to, long: words.long });
    // A stretch is used up too: the next one is hardly over the same hours.
    if (on !== undefined && (at?.from || (given && given.date !== on))) onDay?.(given?.date ?? on);
    // Once the page shows it.
    requestAnimationFrame(() => bringIn(id, floats ? form.current : null, flash));
    return true;
  };

  // A title is one line, so Enter adds it; AI organizing's text has many, sent by the keys set on the
  // device. Not while an input method is still composing.
  const enter = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ai ? isSendKey(e, enterSends) : e.key === "Enter" && !composing(e)) {
      e.preventDefault();
      e.currentTarget.form!.requestSubmit();
    }
  };
  const picks = folder === undefined || inside.length > 1;
  const pick = picks && (
    <button type="button" className="qa-btn folder" onClick={() => setPicking(true)}>
      <FolderGlyph board={board} id={into} size={16} />
      <span>{besideGlyph(board, into)}</span>
    </button>
  );
  const send = (
    <Tip label={ai ? tr("交给 AI 添加") : tr("添加")}>
      {/* In the editor, not taking the focus from its text: sending closes it for the bar's, the keyboard still up. */}
      <button type="submit" className="qa-btn icon send" disabled={empty} onMouseDown={(e) => expanded && e.preventDefault()}>
        <Icon of={ArrowUp} size={18} width={2.2} />
      </button>
    </Tip>
  );
  const clip = (
    <ChooseFiles className="qa-btn icon" label={tr("添加附件")} onAdd={(list) => void addFiles(list)}>
      <Icon of={Paperclip} size={16} />
    </ChooseFiles>
  );
  // Not taking the focus from the text: on a phone the keyboard would go down and come up again.
  const spark = (
    <Tip label={tr("AI 添加")}>
      <button type="button" className={`qa-btn icon${ai ? " on" : ""}`} aria-pressed={ai} onMouseDown={(e) => e.preventDefault()} onClick={() => void switchMode()}>
        <Icon of={Sparkles} size={16} />
      </button>
    </Tip>
  );
  // Set, it has the fill of a chip.
  const dated = !ai && (
    <Tip label={tr("截止时间")}>
      <button type="button" className={`qa-btn icon${due || set.due_after ? " set" : ""}`} onClick={() => setDating("due")}>
        <Icon of={Clock} size={16} />
      </button>
    </Tip>
  );
  // Not taking the focus from the text either: the new task page's title takes it on, the keyboard still up.
  const unfold = !ai && (
    <Tip label={tr("展开")}>
      <button type="button" className="qa-btn icon" onMouseDown={(e) => e.preventDefault()} onClick={() => setFull(true)}>
        <Icon of={ChevronUp} size={18} />
      </button>
    </Tip>
  );
  // Nor this: the editor's text takes it on.
  const expand = ai && tall && (
    <Tip label={tr("展开编辑")}>
      <button type="button" className="qa-btn icon expand" onMouseDown={(e) => e.preventDefault()} onClick={() => setExpanded(true)}>
        <Icon of={ChevronUp} size={18} />
      </button>
    </Tip>
  );

  return (
    <>
      {slot === undefined ? unfolder : slot && createPortal(unfolder, slot)}
      <form
        ref={form}
        className={`quick-add${layered ? " layered" : ""}${shut ? " shut" : ""}${folds ? " folds" : ""}`}
        hidden={gone}
        onSubmit={submit}
        onFocus={() => setActive(true)}
        onKeyDown={(e) => {
          if (!folds || e.key !== "Escape" || e.defaultPrevented || composing(e)) return;
          e.preventDefault();
          flushSync(fold);
          plus.current?.focus();
        }}
      >
        {dropping && <div className="drop-cover">{tr("松开添加附件")}</div>}
        <div className="qa-field">
          <StagedFiles files={staged} unseen={hidden} toVision={toVision} onRemove={unstage} />
          {!ai && <SetChips set={set} due={due} board={board} now={now} onOpen={openChip} onClear={clearChip} onToday={early && !lines ? (today) => keepSet({ ...set, today }) : undefined} />}
          {/* A title pasted on many lines is joined into one, unless each is to be a task. */}
          {lines && (
            <div className="set-chips">
              {[false, true].map((chained) => (
                <button key={`${chained}`} type="button" className="set-chip ghost turn" onMouseDown={(e) => e.preventDefault()} onClick={() => split(lines, chained)}>
                  {chained && <Icon of={Link} size={14} />}
                  {chained ? tr("拆成 {{count}} 项并串联", { count: lines.length }) : tr("拆成 {{count}} 项", { count: lines.length })}
                </button>
              ))}
            </div>
          )}
          {completion.around(
            <div className="qa-input">
              {marks.length > 0 && <Marked text={title} spans={marks} scroller={scroller} />}
              <textarea
              {...completion.props}
              onPaste={files.onPaste}
              onClick={tapped}
              onScroll={(e) => scroller.current && (scroller.current.scrollTop = e.currentTarget.scrollTop)}
              ref={area}
              rows={1}
              value={title}
              onFocus={() => title === "" && prefill && edit(prefill)}
              onChange={({ target: { value } }) => (ai ? edit(value) : edit(oneLine(value), linesIn(value)), completion.look())}
              onKeyDown={(e) => completion.key(e) || enter(e)}
              placeholder={when ? /^\d/.test(when) ? tr("添加到 {{when}}", { when }) : tr("添加到{{when}}", { when }) : ai ? tr("交给 AI 添加事项") : tr("添加事项")}
              autoComplete="off"
              enterKeyHint={ai ? undefined : "done"}
              aria-label={ai ? tr("交给 AI 添加的内容") : when ? tr("新事项标题，截止{{when}}", { when }) : tr("新事项标题")}
            />
            </div>,
          )}
        </div>
        {layered ? (
          <div className="qa-row" inert={shut}>
            <div className="qa-row-in">
              <div className="qa-btns">
                {/* 自用：时钟与回形针固定互换为「时钟在前」。 */}
                {dated}{aiOn && spark}{clip}
                {unfold}
                {expand}
              </div>
              <div className="qa-btns">
                {pick}
                {send}
              </div>
            </div>
          </div>
        ) : (
          <div className="qa-side">
            {expand}
            <div className="qa-btns">
              {/* 自用：时钟与回形针固定互换为「时钟在前」。 */}
              {dated}{aiOn && spark}{clip}
              {unfold}
              {pick}
              {send}
            </div>
          </div>
        )}
      </form>
      {expanded && (
        <Editor
          text={title}
          staged={staged}
          unseen={hidden}
          toVision={toVision}
          files={files}
          onEdit={edit}
          onUnstage={unstage}
          onEnter={enter}
          onSubmit={() => !empty && organize() && closeTo(setExpanded)}
          onClose={() => closeTo(setExpanded)}
          clip={clip}
        >
          {pick}
          {send}
        </Editor>
      )}
      {full && (
        <NewTaskPage
          title={title}
          onTitle={edit}
          set={set}
          onSet={keepSet}
          due={dueAdded}
          onDates={fixDates}
          into={goes}
          onFolder={picks ? () => setPicking(true) : undefined}
          onDating={setDating}
          staged={staged}
          onStage={(list) => void addFiles(list)}
          onUnstage={unstage}
          canAdd={!blank(title)}
          onAdd={() => add() && closeTo(setFull)}
          onClose={() => closeTo(setFull)}
        />
      )}
      {dating && (
        <DatesEditor
          task={{ due: dueAdded ?? null, ...(set.due_after && { due_after: set.due_after }), start: set.start ?? null, start_time: set.start_time, start_reminders: set.start_reminders, remind_at: set.remind_at }}
          tab={dating}
          prereqs={!!set.before?.length}
          endedAs={null}
          adding={{ day: dueOn, time: at?.time }}
          onSave={fixDates}
          onClose={() => setDating(null)}
        />
      )}
      {picking && (
        <FolderPicker
          mode="add"
          top={inCard ? undefined : (folder ?? undefined)}
          current={into}
          onPick={pickInto}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

/** AI organizing's text on a page of its own, to write at length: full screen on a phone, a large
 * window on a computer. Kept outside the bar's form, which would otherwise get its submits too. */
function Editor(props: {
  text: string;
  staged: Staged[];
  unseen?: Map<string, string>;
  toVision?: () => void;
  /** What pasting files does. */
  files: { onPaste(e: React.ClipboardEvent): void };
  onEdit(text: string): void;
  onUnstage(f: Staged): void;
  onEnter(e: React.KeyboardEvent<HTMLTextAreaElement>): void;
  onSubmit(): void;
  onClose(): void;
  /** The button to add files, at the start of the foot. */
  clip: React.ReactNode;
  children: React.ReactNode;
}) {
  const root = useContext(RootContext);
  const area = useRef<HTMLTextAreaElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useLeave([scrim, page]);
  useBack("dialog", props.onClose);
  return (
    <Dialog.Root open onOpenChange={(o) => !o && props.onClose()}>
      <Dialog.Portal container={root}>
        <Dialog.Overlay ref={scrim} className="modal-scrim enter" />
        <Dialog.Content
          ref={page}
          className="editor enter"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            focusAtEnd(area.current!);
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
          asChild
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              props.onSubmit();
            }}
          >
            <div className="modal-head">
              <Dialog.Title asChild>
                <h3>{tr("AI 添加")}</h3>
              </Dialog.Title>
              <Tip label={tr("收起")}>
                <Dialog.Close className="icon-btn" onMouseDown={(e) => e.preventDefault()}>
                  <Icon of={ChevronDown} />
                </Dialog.Close>
              </Tip>
            </div>
            <StagedFiles files={props.staged} unseen={props.unseen} toVision={props.toVision} onRemove={props.onUnstage} />
            <textarea
              ref={area}
              value={props.text}
              onChange={(e) => props.onEdit(e.target.value)}
              onKeyDown={props.onEnter}
              onPaste={props.files.onPaste}
              placeholder={tr("交给 AI 添加事项")}
              aria-label={tr("交给 AI 添加的内容")}
            />
            <div className="editor-foot">
              {props.clip}
              {props.children}
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
