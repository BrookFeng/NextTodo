// The calendar's time grid (docs/ui/calendar.md): a week by the hour, what is due in half-hour cells, from
// when it starts that day if it does, and what is due on a day alone above them; a tap on an empty cell
// picks it to add to.

import { type ComponentProps, type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { Board } from "../domain/board";
import { completionKey } from "../domain/data";
import { day, isoTime, monthDay, weekdayLong, weekdayName, weekdayOf } from "../domain/dates";
import { type Block, type Piece, firstLook, fit, laneSpans, layOut, opensAt, type Slot, slotTime, spanOf, spansBetween, timed } from "../domain/timegrid";
import { widgetLabel } from "../desktop";
import { useCalendarShows } from "../next-filter";
import { useMarked } from "./tags";
import { useView } from "../session";
import { Batches } from "../ui/batches";
import { Modal } from "../ui/feedback";
import { useWideWindow } from "../ui/hooks";
import { Icon, Plus } from "../ui/icons";
import { ContextMenu } from "../ui/menu";
import { type Tint, blockTint } from "../ui/tint";
import { useTaskActions } from "./actions";
import { useChoice } from "./batch";
import { across, dragOf, sizable } from "./calendar-drag";
import { useTaskColor } from "./folder-look";
import { DayNote, daySpoken, useDayShown } from "./daynote";
import { useSelection } from "./nav";
import { hourHigh, useHourZoom } from "./timegrid-zoom";
import { useTyped } from "./typed";
import { Occurrence, type RowActions, TaskRow, TimeDoneRow, useTaskMenu } from "./rows";
import { textScale } from "../text-scale";
import { tr } from "../i18n";

/** How narrow a block may be beside others before the system's font size enlarges its text, and the room
 * around each. */
const MIN_BLOCK = 50;
const AROUND = 4;

/** Hour labels this close to now, in minutes, make way for its time; further where an hour is lower than usual, `zoom` times. */
const nearNow = (zoom: number) => Math.max(20, 12.5 / zoom);

/** A block's key among a day's. */
export const keyOf = (b: Block) => (b.record ? `record ${completionKey(b.record)}` : `${b.later ? "later" : "task"} ${b.task.id}${b.part ? ` ${b.part}` : ""}`);

/** Where a block goes: over half hours `[from, to)`, `i`th of `k` side by side. */
const place = (from: number, to: number, i: number, k: number): CSSProperties => ({
  ...across(from, to),
  left: `calc(${i} * 100% / ${k} + ${AROUND / 2}px)`,
  width: `calc(100% / ${k} - ${AROUND}px)`,
});

/** `11月25日 周三` */
const dayName = (date: string) => {
  const d = day(date);
  return tr("{{date}} {{weekday}}", { date: monthDay(d), weekday: weekdayName(d) });
};

/** The week of `days`, or three of them, `picked` among them, with the `blocks` of each (`weekBlocks`); `at`, what is
 * picked on it to add to. `onPick` picks a day, and a half hour of it or none; `onWrite`, a tap on the frame of what is
 * picked, or a mouse's click picking it, is to write what to add there. A stretch is dragged out by `useStretchDrag`, the frame's edges too. */
export function TimeGrid({
  days,
  blocks: week,
  today,
  picked,
  at,
  now,
  onPick,
  onWrite,
  corner,
}: {
  days: string[];
  blocks: Map<string, Block[]>;
  today: string;
  picked: string;
  at: Slot | null;
  now: Date;
  onPick(date: string, at?: Slot): void;
  onWrite(): void;
  /** Left of the days. */
  corner?: ReactNode;
}) {
  const { board } = useView();
  const wide = useWideWindow();
  const noted = useDayShown();
  const actions = useTaskActions();
  const { selected } = useSelection();
  const shows = useCalendarShows(board);
  const marked = useMarked(days[0], days[days.length - 1]);
  /** The half hours of blocks gone together, open in a panel. */
  const [cell, setCell] = useState<{ date: string; from: number; to: number } | null>(null);
  const [allDay, setAllDay] = useState(false);
  // How many blocks a day has room for side by side.
  const cols = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(1);
  const count = days.length;
  useLayoutEffect(() => {
    const el = cols.current!;
    const measured = new ResizeObserver(() => setRoom(Math.max(1, Math.floor(el.clientWidth / count / (MIN_BLOCK * textScale() + AROUND)))));
    measured.observe(el);
    return () => measured.disconnect();
  }, [count]);
  // Opened, and on to another week, at a time worth seeing, below the days that stay on top.
  const head = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const first = days[0];
  useLayoutEffect(() => {
    // Below the days and what stays on top over them.
    mark.current!.style.scrollMarginTop = `${head.current!.offsetHeight + parseFloat(getComputedStyle(head.current!).top)}px`;
    mark.current!.scrollIntoView({ block: "start" });
  }, [first]);
  const grid = useRef<HTMLDivElement>(null);
  const zoom = useHourZoom(grid, cols);
  const minutes = now.getHours() * 60 + now.getMinutes();
  const thisWeek = days.includes(today);
  const fits = wide ? 3 : 2;
  // Spans of dates, and of a day or more, across the row of whole days, a line left in each day for its own
  // or how many more, as the month with titles has them; all of them once it is opened.
  const spans = spansBetween(board, days[0], days[days.length - 1], now, shows, false);
  const folded = laneSpans(spans, days, fits - 1);
  const { lanes } = allDay ? laneSpans(spans, days, Infinity) : folded;
  // Opening a task from the panel closes it.
  const fromPanel: RowActions = { ...actions, open: (t) => (setCell(null), actions.open(t)) };
  // Gone with the week it is in, or once nothing is left in it.
  const inCell =
    cell &&
    week
      .get(cell.date)
      ?.filter(timed)
      .filter((b) => {
        const [from, to] = spanOf(b);
        return from < cell.to && to > cell.from;
      });
  if (cell && !inCell?.length) setCell(null);
  // Nor over what opens meanwhile from it or a snackbar: a copy's details from a block's menu, the tasks
  // added (`/added/…` over the panel's page).
  const [location] = useLocation();
  const [opened, setOpened] = useState({ location, selected });
  if (opened.location !== location || opened.selected !== selected) {
    setOpened({ location, selected });
    setCell(null);
  }
  /** Whether the last press on the half hours was a mouse's: a click doesn't tell in every browser. */
  const mouse = useRef(false);
  /** Whether what is picked was by a finger: its frame has handles to drag it longer by, on a phone from the start. */
  const [touched, setTouched] = useState(() => matchMedia("(pointer: coarse)").matches);
  // A block's menu and the picker it opens send their clicks to the day too, by React's tree.
  const onDay = (e: React.MouseEvent) => e.currentTarget.contains(e.target as Node);

  const blockButton = (b: Block, style?: CSSProperties) => <DayBlock key={keyOf(b)} block={b} now={now} actions={actions} style={style} />;
  return (
    <div ref={grid} className={count > 3 ? "tg whole" : "tg"} style={{ "--days": count, ...(zoom !== 1 && { "--hour": hourHigh(zoom) }) }}>
      <div ref={head} className="tg-head">
        <div className="tg-row">
          <span className="tg-corner">{corner}</span>
          {days.map((d) => (
            <button
              key={d}
              type="button"
              className="tg-day"
              aria-pressed={d === picked}
              aria-current={d === today ? "date" : undefined}
              aria-label={tr("{{weekday}}，{{date}}{{notes}}", { weekday: weekdayLong(day(d)), date: monthDay(day(d)), notes: daySpoken(d, noted, marked.get(d)) })}
              onClick={() => onPick(d)}
            >
              <small>{d === today ? tr("今") : weekdayOf(day(d))}</small>
              <span className="cal-num">{Number(d.slice(8))}</span>
              <DayNote date={d} shown={noted} mark={marked.get(d)} />
            </button>
          ))}
        </div>
        <div className="tg-row tg-allday">
          <span className="tg-gutter">{tr("全天")}</span>
          {days.map((d) => {
            const list = week.get(d)!.filter((b) => !b.time && !b.across);
            // As many as fit folded: the bars, then those of the day alone, the last line how many more.
            const [bars, hidden] = [folded.lanes.get(d)!, folded.over.get(d) ?? 0];
            const left = fits - bars.length;
            const { shown, merged } = hidden ? { shown: list.slice(0, left - 1), merged: list.slice(left - 1) } : fit(list, left);
            const more = merged.length + hidden;
            return (
              <div key={d} className="tg-cell" data-day={d} data-allday="" onClick={(e) => onDay(e) && onPick(d)}>
                {lanes.get(d)!.map((p, lane) =>
                  p ? <SpanBar key={`${keyOf(p.span.block)} ${p.span.to}`} piece={p} now={now} actions={actions} precise tabIndex={0} /> : <span key={`lane ${lane}`} className="tg-lane" aria-hidden />,
                )}
                {(allDay ? list : shown).map((b) => blockButton(b))}
                {more > 0 && (
                  <button type="button" className="tg-label more" onClick={(e) => (e.stopPropagation(), setAllDay(!allDay))}>
                    {allDay ? tr("收起") : `+${more}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="tg-body">
        <div className="tg-hours" aria-hidden>
          {Array.from({ length: 23 }, (_, i) => i + 1)
            .filter((h) => !thisWeek || Math.abs(h * 60 - minutes) >= nearNow(zoom))
            .map((h) => (
              <span key={h} style={{ top: `calc(${h} * var(--hour))` }}>
                {h}:00
              </span>
            ))}
          {thisWeek && (
            <span className="now" style={{ top: `calc(${minutes} / 60 * var(--hour))` }}>
              {isoTime(now)}
            </span>
          )}
        </div>
        <div ref={cols} className="tg-cols" onPointerDown={(e) => (mouse.current = e.pointerType === "mouse")}>
          {thisWeek && <div className="tg-now" style={{ top: `calc(${minutes} / 60 * var(--hour))` }} />}
          {days.map((d) => {
            const pick = (e: React.MouseEvent<HTMLDivElement>) => {
              if (!onDay(e)) return;
              const r = e.currentTarget.getBoundingClientRect();
              onPick(d, { time: slotTime(Math.min(47, Math.floor(((e.clientY - r.top) / r.height) * 48))) });
              setTouched(!mouse.current);
              if (mouse.current) onWrite();
            };
            return (
              <div key={d} className={`tg-col${d === today ? " today" : ""}`} data-day={d} onClick={pick}>
                {d === today && <div className="tg-now-today" style={{ top: `calc(${minutes} / 60 * var(--hour))` }} />}
                {at && d === picked && <PickedFrame at={at} touched={touched} onWrite={onWrite} />}
                {layOut(week.get(d)!.filter(timed), room).map((p) =>
                  "block" in p ? (
                    blockButton(p.block, place(p.from, p.to, p.i, p.k))
                  ) : (
                    <MergedBlock
                      key={`merged ${p.from}`}
                      blocks={p.merged}
                      style={place(p.from, p.to, p.i, p.k)}
                      onOpen={() => setCell({ date: d, from: p.from, to: p.to })}
                    >
                      {p.k > 1 ? `+${p.merged.length}` : tr("{{count}} 项", { count: p.merged.length })}
                    </MergedBlock>
                  ),
                )}
              </div>
            );
          })}
          <div ref={mark} className="tg-mark" style={{ top: `calc(${opensAt(week, now, today)} / 60 * var(--hour))` }} />
        </div>
      </div>
      {cell && inCell && (
        <Modal title={`${dayName(cell.date)} ${slotTime(cell.from)}–${cell.to === 48 ? "24:00" : slotTime(cell.to)}`} onClose={() => setCell(null)}>
          <div className="group tasks">
            <Batches>
              {inCell.map((b) =>
                b.later ? (
                  <Occurrence path key={keyOf(b)} task={b.task} due={cell.date} meta={tr("{{time}} · 之后的一次", { time: b.time })} onOpen={() => fromPanel.open(b.task)} />
                ) : b.record ? (
                  <TimeDoneRow key={keyOf(b)} task={b.task} record={b.record} time={b.time} actions={fromPanel} />
                ) : (
                  <TaskRow key={keyOf(b)} task={b.task} board={board} now={now} path theirs={b.theirs} dueTimeOnly selected={selected === b.task.id} actions={fromPanel} />
                ),
              )}
            </Batches>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** The frame of what is picked to add to: a +, or, once the quick add bar is written in, what is written there, looking as the block
 * it is to be; a caret till there is any. `touched`, picked by a finger, it has handles. */
function PickedFrame({ at, touched, onWrite }: { at: Slot; touched: boolean; onWrite(): void }) {
  const typed = useTyped();
  return (
    <button type="button" className={typed ? "tg-new typed" : "tg-new"} data-sizing={touched ? "" : undefined} aria-label={tr("添加事项")} style={place(...spanOf({ time: at.time, start: at.from }), 0, 1)} onClick={(e) => (e.stopPropagation(), onWrite())}>
      {typed === null ? (
        <Icon of={Plus} size={16} />
      ) : typed ? (
        <span key={typed} ref={fitTitle}>
          {typed}
        </span>
      ) : (
        <i className="tg-caret" />
      )}
      <span className="tg-edge" data-edge="top" aria-hidden />
      <span className="tg-edge" data-edge="bottom" aria-hidden />
    </button>
  );
}

/** The tasks of `blocks` that can be chosen with others (docs/ui/batch.md): as they are now, not other times of them,
 * where the user may change them; none in a desktop widget, which keeps to its view. */
export const choosable = (board: Board, blocks: Block[]) => (widgetLabel !== null ? [] : blocks.filter((b) => !b.later && !b.record && board.editable(b.task.folder_id)).map((b) => b.task));

/** Blocks at one time with no room each, together: opening them, or, while choosing, choosing all of them that can be, or
 * letting them go. */
function MergedBlock({ blocks, style, onOpen, children }: { blocks: Block[]; style: CSSProperties; onOpen(): void; children: ReactNode }) {
  const { board } = useView();
  const choice = useChoice();
  const ids = choice.on ? choosable(board, blocks).map((t) => t.id) : [];
  const chosen = ids.filter((id) => choice.has(id)).length;
  const all = chosen > 0 && chosen === ids.length;
  const look = all ? "chosen" : `${firstLook(blocks)}${chosen > 0 ? " some" : ""}${blocks.every((b) => b.theirs) ? " theirs" : ""}${choice.on && !ids.length ? " off" : ""}`;
  return (
    <button type="button" className={`tg-block merged ${look}`} style={style} aria-pressed={choice.on ? all : undefined} onClick={(e) => (e.stopPropagation(), choice.on ? choice.group(ids) : onOpen())}>
      <span>{children}</span>
    </button>
  );
}

/** What is on a day, which opens its task: a block at its time, or a `label`, for one due on the day
 * alone or in the month with titles. That of a task as it is now has the task's menu on a right click. */
export function DayBlock({
  block,
  now,
  actions,
  label,
  timed,
  ...rest
}: { block: Block; now: Date; actions: RowActions; label?: boolean; timed?: boolean } & Pick<ComponentProps<"button">, "className" | "style" | "tabIndex">) {
  const button = <BlockButton {...rest} block={block} label={label || !block.time} timed={timed} onOpen={() => actions.open(block.task)} />;
  return block.later || block.record ? button : <TaskMenu block={block} now={now} actions={actions}>{button}</TaskMenu>;
}

/** A span's piece in the month with titles (docs/ui/calendar.md): a label across its days in the week, drawn
 * in the first of them. Rounded where it starts and is due, else to the edge, going on in the week before or
 * after. On a phone, as the labels, not one to aim at; on a computer it opens its task. */
export function SpanBar({ piece, now, actions, precise, tabIndex }: { piece: Piece; now: Date; actions: RowActions; precise: boolean; tabIndex: number }) {
  const lookOf = useBlockLook();
  const { board } = useView();
  const { block } = piece.span;
  const className = `tg-span${piece.from ? " from" : ""}${piece.to ? " to" : ""}`;
  // The days' width, the 2 each day keeps on either side between them, and out to the edge at an open end.
  const style = {
    width: `calc(${piece.days * 100}% + ${(piece.days - 1) * 4 + (piece.from ? 0 : 2) + (piece.to ? 0 : 2)}px)`,
    marginLeft: piece.from ? 0 : -2,
  };
  if (precise) return <DayBlock block={block} now={now} actions={actions} label className={className} style={style} tabIndex={tabIndex} />;
  const look = lookOf(block, `tg-label ${className}`);
  return (
    <span {...dragOf(board, block)} className={look.className} style={{ ...style, ...look.style }}>
      {block.task.title}
    </span>
  );
}

/** How a block or a label of `block` looks: by its state, in its folder's colour; or, while choosing, as chosen, or faint
 * where it can't be. */
export function useBlockLook(): (block: Block, kind: string) => Tint {
  const color = useTaskColor();
  const { board } = useView();
  const choice = useChoice();
  return (block, kind) => {
    const can = choice.on && choosable(board, [block]).length > 0;
    if (can && choice.has(block.task.id)) return { className: `${kind} chosen` };
    return blockTint(`${kind} ${block.look}${block.theirs ? " theirs" : ""}${choice.on && !can ? " off" : ""}`, color(block.task));
  };
}

/** A block or a label, `timed` with when it starts that day, or is due; `rest`, where it goes and what a menu around it adds. While
 * choosing, a press chooses it. */
function BlockButton({ block, label, timed, onOpen, ...rest }: { block: Block; label: boolean; timed?: boolean; onOpen(): void } & ComponentProps<"button">) {
  const { board } = useView();
  const choice = useChoice();
  const { id } = block.task;
  // Its edges dragged, longer or shorter (docs/ui/drag.md): the task as it is; of a span ending the next day,
  // where its piece starts or ends it.
  const edges = !choice.on && !label && !block.later && !block.record && sizable(board, block.task, block.part);
  const time = timed && (block.start ?? block.time);
  const look = useBlockLook()(block, time ? "tg-label timed" : label ? "tg-label" : "tg-block");
  const press = (e: React.MouseEvent) => {
    e.stopPropagation();
    const can = choosable(board, [block]).length > 0;
    if (choice.on) return void (can && choice.tap(id, e.shiftKey));
    // Ctrl, or ⌘ on a Mac, where Control with a click is a right click, as on a row.
    if (can && (e.ctrlKey || e.metaKey)) choice.start(id);
    else onOpen();
  };
  return (
    <button
      {...rest}
      type="button"
      className={rest.className ? `${look.className} ${rest.className}` : look.className}
      style={{ ...rest.style, ...look.style }}
      title={block.task.title}
      {...dragOf(board, block)}
      data-part={block.part}
      aria-pressed={choice.on ? choice.has(id) : undefined}
      onClick={press}
    >
      <span key={block.task.title} ref={label ? undefined : fitTitle}>
        {block.task.title}
      </span>
      {time && <time>{time}</time>}
      {edges && block.part !== "tail" && <span className="tg-edge" data-edge="top" aria-hidden />}
      {edges && block.part !== "head" && <span className="tg-edge" data-edge="bottom" aria-hidden />}
    </button>
  );
}

/** A block's title in balanced lines when it fits in the two, else in lines as full as they go, cut
 * after the second: balanced over all its lines, the two shown would hold fewer characters. Again as
 * the block's size changes; a new title is a new `span`. */
function fitTitle(span: HTMLSpanElement) {
  const watch = new ResizeObserver(() => {
    span.classList.remove("cut");
    span.classList.toggle("cut", span.scrollHeight > span.clientHeight);
  });
  watch.observe(span.parentElement!);
  return () => watch.disconnect();
}

/** The task's menu around `children`, on a right click. */
function TaskMenu({ block, now, actions, children }: { block: Block; now: Date; actions: RowActions; children: React.ReactElement }) {
  const { selected } = useSelection();
  const choice = useChoice();
  const { menu, picker } = useTaskMenu(block.task, now, actions, { selected: selected === block.task.id, path: true });
  return (
    <>
      <ContextMenu items={menu} off={choice.on}>{children}</ContextMenu>
      {picker}
    </>
  );
}
