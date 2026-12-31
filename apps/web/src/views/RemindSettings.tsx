// The settings of reminders every device has (docs/ui/settings.md): the reminders a task gets as it is given
// a due date, and in the apps, which remind, whether reminders hide what they are of, the daily digest's
// time, and on a computer whether they show on the app's own card; the ways the server also sends them by,
// where it does.

import { digestTime } from "../builtins";
import { useBuiltIn, useSetPrefs, useView } from "../session";
import { useEffect, useState } from "react";
import { app, portable, quitsClosed } from "../api/http";
import { DAY_REMINDERS, REMINDERS } from "../domain/dates";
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
import { Select, Switch } from "../ui/controls";
import { ChannelRows } from "./Channels";
import { TimeRow } from "./day-time";
import { RemindPick, useRemindBefore, useRemindOn } from "./remind";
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
        <RemindPick
          label={tr("有时间的事项")}
          presets={REMINDERS.map((before) => ({ before }))}
          have={{ due: defaults.timed, from: defaults.timed_from ?? [], start: defaults.timed_start ?? [] }}
          time="00:00"
          onChange={(to) => setPrefs({ reminders: { ...defaults, ...(to.due && { timed: to.due }), ...(to.from && { timed_from: to.from }), ...(to.start && { timed_start: to.start }) } })}
          custom={before}
        />
        <RemindPick
          label={tr("仅有日期的事项")}
          presets={DAY_REMINDERS}
          have={{ due: defaults.dated, from: defaults.dated_from ?? [], start: defaults.dated_start ?? [] }}
          time={undefined}
          onChange={(to) => setPrefs({ reminders: { ...defaults, ...(to.due && { dated: to.due }), ...(to.from && { dated_from: to.from }), ...(to.start && { dated_start: to.start }) } })}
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
              <Switch
                label={tr("弹窗提醒")}
                // Windows shows the notifications of installed apps only (docs/desktop.md#便携版).
                sub={portable ? tr("到时在屏幕角落弹出卡片。便携版无系统通知，关闭后不再提醒") : tr("到时在屏幕角落弹出卡片，直到手动关闭")}
                on={card}
                onChange={setCardShown}
              />
              {card && <Switch label={tr("叠放卡片")} sub={tr("同时有多条提醒时最多显示 3 张")} on={atOnce > 1} onChange={setCardsStacked} />}
            </div>
          )}
          {quitsClosed && <p className="group-note">{tr("从 U 盘或移动硬盘运行时，关闭窗口即退出，不再提醒；最小化后照常提醒。")}</p>}
        </>
      )}
      {pushed && <ChannelRows />}
    </>
  );
}
