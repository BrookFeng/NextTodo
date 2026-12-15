// The settings of reminders every device has (docs/ui/settings.md): the reminders a task gets as it is given
// a due date, and in the apps, which remind, whether reminders hide what they are of, the daily digest's
// time, and on a computer whether they show on the app's own card; the ways the server also sends them by,
// where it does.

import { digestTime } from "../builtins";
import { useBuiltIn, useSetPrefs, useView } from "../session";
import { type ReactNode, useEffect, useState } from "react";
import type { Remind } from "../api/types/Remind";
import { app } from "../api/http";
import { DAY_REMINDERS, MAX_REMINDERS, REMINDERS, inOrder, remindLabel, remindersLabel, startRemindLabel } from "../domain/dates";
import {
  AGAIN_MINUTES,
  badgesHere,
  cardHere,
  setBadgeCounts,
  setCardShown,
  setCardsStacked,
  setDailyDigest,
  setHideReminders,
  setRemindAgain,
  setRemindNotes,
  defaultReminders,
  useBadgeCounts,
  useCardShown,
  useCardsAtOnce,
  useDailyDigest,
  useHideReminders,
  useRemindAgain,
  useRemindNotes,
} from "../remind-settings";
import { MultiSelect, Seg, Select, Switch } from "../ui/controls";
import { Modal, useFeedback } from "../ui/feedback";
import { ChannelRows } from "./Channels";
import { TimeRow } from "./due";
import { useRemindBefore, useRemindOn } from "./remind";
import { tr } from "../i18n";
import type { Counts } from "../domain/badge";
import { NextTodo } from "../native";

/** Whether Android's launcher takes a number on the icon, as Huawei's and Honor's do. */
function useLauncherBadge() {
  const [takes, setTakes] = useState(false);
  useEffect(() => {
    if (app === "android") void NextTodo.reminderSettings().then((s) => setTakes(s.badge === true));
  }, []);
  return takes;
}

/** One row of the defaults: the menu of `presets` and those picked, by the due date and by the start, ordered
 * as for one at `time`; “自定义…” opens a dialog of which it goes by and the rows of `custom`, adding its
 * reminder. */
function Pick<R extends Remind>(p: {
  label: string;
  presets: R[];
  due: R[];
  start: R[];
  time: string | undefined;
  onChange(due: R[], start: R[]): void;
  custom: [ReactNode, R];
}) {
  const [adding, setAdding] = useState(false);
  const [by, setBy] = useState<"due" | "start">("due");
  const { snack } = useFeedback();
  const key = (r: Remind) => JSON.stringify(r);
  // A task given a due date or a start gets them all, and can't be saved with more.
  const set = (due: R[], start: R[]) =>
    due.length + start.length > MAX_REMINDERS ? snack(tr("提醒最多 {{MAX_REMINDERS}} 个", { MAX_REMINDERS })) : p.onChange(due, start);
  const [due, start] = [inOrder(p.due, p.time), inOrder(p.start, p.time)];
  // From the time back.
  const listed = (have: R[]) => inOrder([...p.presets, ...have], p.time).reverse();
  const [dueListed, startListed] = [listed(due), listed(start)];
  return (
    <>
      <MultiSelect
        label={p.label}
        text={remindersLabel([...due.map(remindLabel), ...start.map(startRemindLabel)])}
        groups={[
          { label: tr("截止"), options: dueListed.map((r) => ({ value: `due ${key(r)}`, text: remindLabel(r) })) },
          { label: tr("开始"), options: startListed.map((r) => ({ value: `start ${key(r)}`, text: startRemindLabel(r) })) },
        ]}
        value={[...due.map((r) => `due ${key(r)}`), ...start.map((r) => `start ${key(r)}`)]}
        onChange={(keys) =>
          set(
            dueListed.filter((r) => keys.includes(`due ${key(r)}`)),
            startListed.filter((r) => keys.includes(`start ${key(r)}`)),
          )
        }
        none={tr("不提醒")}
        more={[tr("自定义…"), () => setAdding(true)]}
      />
      {adding && (
        <Modal
          title={tr("自定义提醒")}
          onClose={() => setAdding(false)}
          footer={
            <>
              <button className="text-btn" onClick={() => setAdding(false)}>
                {tr("取消")}
              </button>
              <button
                className="filled-btn"
                onClick={() => (by === "due" ? set(inOrder([...due, p.custom[1]], p.time), start) : set(due, inOrder([...start, p.custom[1]], p.time)), setAdding(false))}
              >
                {tr("添加")}
              </button>
            </>
          }
        >
          <div className="due-mode">
            <Seg<"due" | "start">
              label={tr("参照时间")}
              items={[
                ["due", tr("截止时间")],
                ["start", tr("开始时间")],
              ]}
              value={by}
              onChange={setBy}
            />
          </div>
          <div className="group settings">{p.custom[0]}</div>
        </Modal>
      )}
    </>
  );
}

export function RemindSettings() {
  const { board } = useView();
  const defaults = defaultReminders(board);
  const setPrefs = useSetPrefs();
  const before = useRemindBefore();
  const on = useRemindOn();
  const hidden = useHideReminders();
  const notes = useRemindNotes();
  const digest = useDailyDigest();
  const again = useRemindAgain();
  const card = useCardShown();
  const atOnce = useCardsAtOnce();
  const badge = useBadgeCounts();
  const launcherBadge = useLauncherBadge();
  const pushed = useBuiltIn("push");
  return (
    <>
      <div className="group settings">
        {/* Only so far before the time: one by the day, 当天 09:00 say, would come after a task due
            earlier. Any time orders those alike. */}
        <Pick
          label={tr("有时间的事项")}
          presets={REMINDERS.map((before) => ({ before }))}
          due={defaults.timed}
          start={defaults.timed_start ?? []}
          time="00:00"
          onChange={(timed, timed_start) => setPrefs({ reminders: { ...defaults, timed, timed_start } })}
          custom={before}
        />
        <Pick
          label={tr("仅有日期的事项")}
          presets={DAY_REMINDERS}
          due={defaults.dated}
          start={defaults.dated_start ?? []}
          time={undefined}
          onChange={(dated, dated_start) => setPrefs({ reminders: { ...defaults, dated, dated_start } })}
          custom={on}
        />
      </div>
      {(badgesHere || launcherBadge) && (
        <div className="group settings">
          <Select<Counts | "off">
            look="row"
            label={tr("图标上的数字")}
            items={[
              ["off", tr("不显示")],
              ["overdue", tr("已逾期")],
              ["today", tr("今天截止和已逾期")],
              ["next", tr("接下来的全部")],
            ]}
            value={badge ?? "off"}
            onChange={(v) => setBadgeCounts(v === "off" ? null : v)}
          />
        </div>
      )}
      {app && (
        <>
          <div className="group settings">
            <Switch label={tr("显示描述")} sub={tr("通知中显示事项描述的第一行")} on={notes && !hidden} disabled={hidden} onChange={setRemindNotes} />
            <Switch label={tr("隐藏通知内容")} sub={tr("通知中不显示事项的标题和文件夹")} on={hidden} onChange={setHideReminders} />
          </div>
          {digestTime(board) && (
            <div className="group settings">
              <TimeRow label={tr("每日汇总时间")} value={digest.time} onChange={(time) => setDailyDigest({ ...digest, time })} />
            </div>
          )}
          <div className="group settings">
            <Select
              look="row"
              label={tr("未处理时再次提醒")}
              items={[["off", tr("关")], ...AGAIN_MINUTES.map((m): [string, string] => [String(m), tr("每 {{count}} 分钟", { count: m })])]}
              value={again === null ? "off" : String(again)}
              onChange={(v) => setRemindAgain(v === "off" ? null : Number(v))}
            />
          </div>
          {again !== null && (
            <p className="group-note">
              {/* The system calendar reminds on HarmonyOS, and doesn't tell the app the reminder was seen. */}
              {app === "harmony" ? tr("最多再提醒 3 次。完成后不再提醒。") : tr("最多再提醒 5 次。打开通知、完成或稍后提醒后不再提醒。")}
            </p>
          )}
          {cardHere && (
            <div className="group settings">
              <Switch label={tr("弹窗提醒")} sub={tr("到时在屏幕角落弹出卡片，直到手动关闭")} on={card} onChange={setCardShown} />
              {card && <Switch label={tr("叠放卡片")} sub={tr("同时有多条提醒时最多显示 3 张")} on={atOnce > 1} onChange={setCardsStacked} />}
            </div>
          )}
        </>
      )}
      {pushed && <ChannelRows />}
    </>
  );
}
