//! The tasks a model made held to what the text says: what can be put right of them is, and what only may be wrong is for the
//! model to look at once more (docs/ai.md#提示词和结果).

use std::collections::BTreeSet;

use nexttodo_core::model::{Date, Tag, Time};
use serde_json::{Map, Value};

use super::{CLAUSE_ENDS, Picked, Says, digit, hours, is_han, pair};
use crate::tools::typed::{BY_DAYS_OFF, DueText, FESTIVALS, lunar_day_of, number};

/// What things to do begin with, of one character: enough to tell several of them from one with several things in it.
const ACTIONS: &str = "买取寄去交洗修打发写看办订改问找做还借拿送约查收倒扔擦拖晒搬装换";

/// What is said of what a program does again and again by itself.
const BY_ITSELF: [&str; 3] = ["自动", "脚本", "定时任务"];

impl Says {
    /// What `tasks`, as a model wrote them, may have wrong: one of nothing in the text, of several things, twice there, or in words only spoken; a
    /// day the text names with its date in none of them, or no day, hour, reminder or repeat in any where it has one; a date gone by; a link or the
    /// like not in any to the letter, or a name; a repeat of what may be a program's to do, that goes on for ever where the text may
    /// have an end to it, or whose first time is further off than the next; a due date some days after nothing.
    pub fn doubts(&self, tasks: &[Value]) -> Vec<String> {
        const TIMES: [&str; 5] = ["due", "start", "done", "due_after", "remind"];
        let times: Vec<String> =
            tasks.iter().flat_map(|t| TIMES.iter().map(|f| &t[*f])).filter(|v| !v.is_null()).map(Value::to_string).collect();
        let text = |t: &Value, field: &str| t[field].as_str().unwrap_or_default().to_owned();
        let texts: Vec<String> = tasks.iter().map(|t| text(t, "title") + "\n" + &text(t, "description")).collect();
        let mut doubts = self.days_missed(&times);
        let said = self.text.as_deref().unwrap_or_default();
        for festival in FESTIVALS.iter().map(|(name, ..)| name).filter(|f| said.contains(**f) && !times.iter().any(|t| t.contains(**f))) {
            doubts.push(format!("原文说的“{festival}”，时间写成“农历{festival}”"));
        }
        if self.has("a day") && times.is_empty() && doubts.is_empty() {
            doubts.push("原文说了日子，却没有一项写了时间".to_owned());
        }
        if self.has("an hour") && !times.iter().any(|t| t.contains(':')) {
            doubts.push("原文说了几点，却没有一项的时间写了几点".to_owned());
        }
        // `第 3、4 节`, whose hours only a timetable tells.
        if hours(said) == 0 && pair(said, |a, b| digit(a) && b == '节') && times.iter().any(|t| t.contains(':')) {
            doubts.push("第几节课不是几点：原文没说几点的，时间只写日期，节次写进标题或描述".to_owned());
        }
        let none = |field: &str| tasks.iter().all(|t| t[field].is_null());
        let then = tasks.len() == 1 && self.reminds_then(&text(&tasks[0], "due"));
        if self.has("a reminder") && tasks.iter().all(|t| unset(&t["remind"])) && !then {
            doubts.push("原文说了提醒，却没有一项写 remind".to_owned());
        }
        let early = |r: &Value| match r.as_str() {
            Some(r) => r.starts_with(|c| ('1'..='9').contains(&c)) && !r.contains(':'),
            None => r.as_i64().is_some_and(|minutes| minutes > 0),
        };
        if then && listed(tasks[0]["remind"].clone()).iter().any(early) {
            doubts.push("原文没说提前多久：到时候提醒的，remind 写 0".to_owned());
        }
        // From a day alone, no one is so many minutes ahead; and at what time that is, the model isn't to reckon.
        let at = |t: &Value| text(t, "due").contains(':') || text(t, "start").contains(':');
        let ahead = |t: &Value| listed(t["remind"].clone()).iter().any(|r| !r.is_null() && !r.as_str().is_some_and(|r| r.contains(':')));
        if self.has("a reminder") && minutes_ahead(said) && !tasks.iter().any(|t| at(t) && ahead(t)) {
            doubts.push("原文说提前几分钟、几小时提醒的，那件事的 due 写上几点，remind 写提前多久，如 \"30m\"".to_owned());
        }
        for tag in self.tags.iter().filter(|tag| tasks.len() > 1 && !tasks.iter().any(|t| tagged(t, tag))) {
            doubts.push(format!("原文用 # 写的“{}”没有加进哪一项的 tags", tag.as_str()));
        }
        if let Some(me) = self.me.as_ref().filter(|_| ["我来", "我负责", "由我"].iter().any(|w| said.contains(w)))
            && !tasks.iter().any(|t| t["assign"].as_array().is_some_and(|to| to.iter().any(|u| u == me)))
        {
            doubts.push(format!("原文说了“我”来做的，那一项写上 \"assign\": [\"{me}\"]"));
        }
        if some_days_after(said) && none("due_after") {
            doubts.push("原文说某件事以后几天内要做的，从那件事做完算起，写 due_after，那件事写进它的 requires".to_owned());
        }
        for left_out in conditional(said).filter(|c| !texts.iter().any(|t| overlaps(c, t))) {
            doubts.push(format!("原文说的“{left_out}”没有写进哪一项：有条件的也是要做的事，连条件一起写"));
        }
        for of in reminded_of(said) {
            if of.chars().count() > 1 && !texts.iter().any(|t| overlaps(&of, t)) {
                doubts.push(format!("原文说的“{of}”没有写进哪一项：另外一件事的，单独写一项；到时候提醒的，写进那件事的描述"));
            }
        }
        if self.has("each time") && none("repeat") && !BY_ITSELF.iter().any(|w| said.contains(w)) {
            doubts.push("原文说的“每……”，是人每次都要做一遍的，写上 repeat；只是说情况的不写".to_owned());
        }
        for missing in self.exact.iter().filter(|x| !texts.iter().any(|t| t.contains(x.as_str()))) {
            doubts.push(format!("原文里的 {missing} 没有原样写进哪一项"));
        }
        let all = tasks.iter().map(Value::to_string).collect::<String>().to_lowercase();
        for missing in self.names.iter().filter(|w| !all.contains(w.as_str())) {
            doubts.push(format!("原文里的 {missing} 没有写进哪一项"));
        }
        // What it is told to write for each, for it to be thought of.
        let unsaid = |fields: &[&str]| tasks.iter().any(|t| fields.iter().all(|f| t[*f].is_null()));
        if self.has("open") && unsaid(&["requires", "required_by", "after", "before"]) {
            doubts.push("每一项都写 requires 和 required_by：和 open_tasks 里的哪一件有先后，都没有的写 []".to_owned());
        }
        if self.has("folders") && unsaid(&["folder"]) {
            doubts.push("每一项都写 folder".to_owned());
        }
        for (i, (t, texts)) in tasks.iter().zip(&texts).enumerate() {
            let title = text(t, "title");
            for other in tasks[..i].iter().filter(|o| o["due"] == t["due"]).map(|o| text(o, "title")) {
                if shared(&title, &other).max(shared(&other, &title)) >= 0.9 {
                    doubts.push(format!("“{other}”和“{title}”是同一件事吗？是的只写一项"));
                }
            }
            if self.text.as_ref().is_some_and(|said| !is_from(&title, said)) {
                doubts.push(format!("原文没有说到“{title}”"));
            }
            let description = text(t, "description");
            if self.text.is_some() && !is_from(&description, said) {
                doubts.push(format!("“{title}”的描述原文没有说到，标题已经说全的不写描述"));
            }
            if description.to_lowercase() == said.trim() && !said.trim().is_empty() {
                doubts.push(format!("“{title}”的描述照抄了原文：已经写进标题和别的字段的不再写"));
            }
            if title.contains('、') && title.split('、').all(|part| part.trim_start().starts_with(|c| ACTIONS.contains(c))) {
                doubts.push(format!("“{title}”是一件事，还是几件能分开做的？能分开做的各写一项"));
            }
            if self.text.is_some() && ["嗯", "呃", "哦对了"].iter().any(|w| texts.contains(w)) {
                doubts.push(format!("“{title}”里还有口头的话，改成书面语"));
            }
            if !t["due_after"].is_null() && ["requires", "after"].iter().all(|f| t[*f].as_array().is_none_or(Vec::is_empty)) {
                doubts.push(format!("“{title}”写了 due_after，从哪一件做完算起，写进它的 requires"));
            }
            // At 23:55 for what is due at midnight: that evening, or the one before?
            if let Some(due) = clock(&text(t, "due")).filter(|due| due.as_str() < "06:00") {
                for at in listed(t["remind"].clone()).iter().filter_map(Value::as_str) {
                    if Time::try_from(at.to_owned()).is_ok_and(|at| at > due) {
                        doubts.push(format!("“{title}”{} 就截止，{at} 的提醒在它之后：要在前一天提醒的写 \"1d {at}\"", due.as_str()));
                    }
                }
            }
            let date = |field: &str| date(text(t, field).get(..10)?);
            let from_today = |day: &Date| self.today.as_ref().map(|today| day.days_after(today));
            if let Some(repeat) = t["repeat"].as_str() {
                if every(repeat).1.starts_with('y') && ["每月", "每个月"].iter().any(|w| said.contains(w)) && !said.contains('年') {
                    doubts.push(format!("“{title}”的 repeat 写成了每年：原文说的是每月，写 1m"));
                }
                if let Some(week) = this_week(said).filter(|_| ["workdays", "sixdays"].contains(&repeat)) {
                    doubts.push(format!("“{title}”是按大小周上班的日子做的，还是每个工作日？按大小周的，原文说了这周是哪种，写 {week}"));
                }
                if let Some(first) = date("due").filter(|d| from_today(d).is_some_and(|days| days > round(repeat))) {
                    doubts.push(format!("“{title}”的第一次是 {}：due 只写第一次的那一天，到哪天为止写在 repeat_until 里", first.as_str()));
                }
                if self.has("an end") && t["repeat_until"].is_null() && date("due").is_some() && !text(t, "due").contains(" - ") {
                    doubts.push(format!("“{title}”是一直重复下去，还是到哪天为止？原文说了到哪天的写上 repeat_until"));
                }
                if BY_ITSELF.iter().any(|w| texts.contains(w)) {
                    doubts.push(format!("“{title}”写了 repeat，就是每个周期都要人重新做一遍；以后由程序自己做的，去掉 repeat 和 due"));
                }
            } else if t["done"].is_null() {
                for field in ["due", "start"] {
                    if let Some(gone) = date(field).filter(|d| from_today(d).is_some_and(|days| days < 0)) {
                        doubts.push(format!("“{title}”的 {field} {} 已经过去了", gone.as_str()));
                    }
                }
            }
        }
        doubts
    }

    /// The near days the text names that none of `times`, as a model wrote them, is on.
    pub fn days_missed(&self, times: &[String]) -> Vec<String> {
        let missed = self.days.iter().filter(|(_, day)| !times.iter().any(|t| t.contains(day.as_str())));
        missed.map(|(said, day)| format!("“{said}”是 {}，却没有一项的时间是这天", day.as_str())).collect()
    }

    /// Puts right `fields`, a task's as a model wrote them: without a clock, reminders, tags and an end to its repeat that aren't in
    /// the text, with what that leaves open of a due date as picked in the calendar, and with its repeat as it can only be meant. What
    /// is said of a span is of its start, but for what is by its end. `alone`, the only one made.
    pub fn hold(&self, fields: &mut Map<String, Value>, alone: bool) {
        for (field, said) in [("remind", "remind"), ("repeat_until", "until"), ("tags", "tag")] {
            if !self.has(said) {
                fields.remove(field);
            }
        }
        if let Some(remind) = fields.get_mut("remind") {
            let mut each = listed(remind.take());
            *remind = if each.len() == 1 { each.remove(0) } else { Value::Array(each) };
        }
        if alone && fields.get("remind").is_none_or(unset) && self.reminds_then(&text(fields, "due")) {
            fields.insert("remind".into(), 0.into());
        }
        if alone && !self.tags.is_empty() && !fields.contains_key("tags") {
            fields.insert("tags".into(), self.tags.iter().map(Tag::as_str).collect());
        }
        // The day before, as it was said, rather than on that date: it goes with what it is of, put off. Of several, which it is said of
        // isn't sure.
        if alone
            && self.has("the day before")
            && let Some(due) = text(fields, "due").get(..10).and_then(date)
        {
            each(fields.get_mut("remind"), |r| {
                let on =
                    r.as_str().and_then(|r| r.split_once(' ')).filter(|(day, _)| date(day).is_some_and(|day| due.days_after(&day) == 1));
                if let Some((_, at)) = on {
                    *r = format!("1d {at}").into();
                }
            });
        }
        if !self.has("clock") {
            for field in ["due", "start", "due_after"] {
                if let Some(Value::String(s)) = fields.get_mut(field) {
                    *s = dated(s);
                }
            }
            // `1d 00:00` for a day before, `2026-12-24 00:00` for that day.
            each(fields.get_mut("remind"), |r| {
                if let Some((day, _)) =
                    r.as_str().and_then(|s| s.split_once(' ')).filter(|(day, _)| !matches!(*day, "from" | "start" | "end"))
                {
                    *r = if date(day).is_some() { format!("{day} 09:00") } else { day.to_owned() }.into();
                }
            });
        }
        // On a day alone: at nine, as days ahead are.
        each(fields.get_mut("remind"), |r| {
            if let Some(day) = r.as_str().filter(|r| date(r).is_some() || r.starts_with("农历") && !r.contains(':')) {
                *r = format!("{} 09:00", day.trim()).into();
            }
        });
        // `写脚本每周自动备份`: made once; of several, what is made at least.
        let makes = ["写", "编写", "做", "配", "设", "搭", "建", "创建", "开发", "实现", "部署"];
        let made = alone || makes.iter().any(|w| text(fields, "title").starts_with(w));
        if made && self.has("by itself") && fields.contains_key("repeat") {
            fields.remove("repeat");
            fields.remove("repeat_until");
            // Its first time, which a repeat has to have.
            if !self.has("a day") {
                fields.remove("due");
            }
        }
        if let Some(picked) = &self.picked {
            picked.fill(fields, self.has("day"));
        }
        self.hold_hour(fields);
        self.hold_repeat(fields);
        let span = DueText::try_from(text(fields, "due")).is_ok_and(|d| d.from.is_some());
        each(fields.get_mut("remind"), if span { from_start } else { at_due });
    }

    /// The due date in `fields`: at an hour of today that is gone, the evening's.
    pub fn hold_hour(&self, fields: &mut Map<String, Value>) {
        if let Some(evening) = self.evening(&text(fields, "due")) {
            fields.insert("due".into(), evening.into());
        }
    }

    /// `due` twelve hours later, where it is of today and has gone by, a span once it is over, that is still to come, and the text says
    /// nothing of the morning nor has it to the letter, `05:00`: `今天五点` at three in the afternoon.
    fn evening(&self, due: &str) -> Option<String> {
        let (said, today, now) = (self.text.as_deref()?, self.today.as_ref()?, self.now.as_ref()?);
        let clocks = due.strip_prefix(today.as_str())?.trim();
        let hours = clocks.split('-').map(|at| Time::try_from(at.trim().to_owned()).ok()).collect::<Option<Vec<_>>>()?;
        let later = |at: &Time| {
            let (h, m) = at.as_str().split_once(':')?;
            let h = h.parse::<u32>().ok().filter(|h| (1..12).contains(h))? + 12;
            Some(format!("{h}:{m}"))
        };
        let evening = hours.iter().map(later).collect::<Option<Vec<_>>>()?;
        let morning = ["早", "晨", "上午", "am"].iter().any(|w| said.contains(w)) || hours.iter().any(|at| said.contains(at.as_str()));
        (self.has("an hour") && !morning && hours.last()? <= now && evening.last()?.as_str() > now.as_str())
            .then(|| format!("{} {}", today.as_str(), evening.join("-")))
    }

    /// Whether the text asks to be reminded of the one thing `due` as it is.
    fn reminds_then(&self, due: &str) -> bool {
        self.has("a reminder") && self.has("then") && clock(due).is_some()
    }

    /// The repeat in `fields`: with no start but its first day; by the lunar calendar where its first time is; from the first to the last day of a span it comes
    /// round more than once in; of a big and a small week in turn, by the one the text says this is; of a shift, as many days on
    /// and off as it says.
    fn hold_repeat(&self, fields: &mut Map<String, Value>) {
        let (due, repeat) = (text(fields, "due"), text(fields, "repeat"));
        if repeat.is_empty() {
            return;
        }
        if text(fields, "start") == due.split(' ').next().unwrap_or_default() {
            fields.remove("start");
        }
        if let Some(day) = due.strip_prefix("农历") {
            let (every, unit) = every(&repeat);
            let lunar = match unit {
                "y" => format!("{every}ly"),
                "m" => format!("{every}lm:{}", lunar_day_of(day).unwrap_or(1)),
                _ => return,
            };
            fields.insert("repeat".into(), lunar.into());
        } else if let Some((from, to)) = due.split_once(" - ").and_then(|(from, to)| date(from).zip(date(to)))
            && to.days_after(&from) >= round(&repeat)
        {
            fields.insert("due".into(), from.as_str().into());
            fields.entry("repeat_until").or_insert(to.as_str().into());
        }
        let Some(said) = self.text.as_deref() else { return };
        // By its name, or the days of both weeks written out.
        let days = |week: &str| week.split(',').map(|day| day.trim().parse().unwrap_or(0)).collect::<Vec<u8>>();
        let weeks = repeat.strip_prefix("2w:").and_then(|weeks| weeks.strip_suffix(BY_DAYS_OFF).unwrap_or(weeks).split_once('/'));
        let written_out = weeks.map(|(one, other)| [days(one), days(other)]).is_some_and(|mut weeks| {
            weeks.sort_by_key(Vec::len);
            weeks == [vec![1, 2, 3, 4, 5], vec![1, 2, 3, 4, 5, 6]]
        });
        if (["bigweek", "smallweek"].iter().any(|week| repeat.contains(week)) || written_out)
            && let Some(this) = this_week(said)
        {
            fields.insert("repeat".into(), this.into());
        }
        let (shift, first) = repeat.split_at(repeat.find('@').unwrap_or(repeat.len()));
        if shift.ends_with("off")
            && let Some(shift) = shift_of(said)
        {
            fields.insert("repeat".into(), (shift + first).into());
        }
    }
}

/// What `text` asks to be reminded of, `检查答案` in `提前十分钟提醒我检查一下答案`: nothing where that is all it says.
fn reminded_of(text: &str) -> impl Iterator<Item = String> {
    let said = |words: &str| {
        let what = words.split(CLAUSE_ENDS).next().and_then(|c| c.split('、').next()).unwrap_or_default();
        ["一下", "就行", "就好", "即可"].iter().fold(what.trim().to_owned(), |what, filler| what.replace(filler, ""))
    };
    ["提醒我", "记得", "别忘了", "叫我"].into_iter().flat_map(|w| text.split(w).skip(1)).map(said).filter(|what| !what.starts_with('们'))
}

/// Whether `text` has something to be done within so many days of something else: `开出来以后一周内寄给客户`.
fn some_days_after(text: &str) -> bool {
    text.split('后').skip(1).any(|then| {
        let then = then.split(CLAUSE_ENDS).next().unwrap_or_default();
        let days = then.split_once('内').map_or("", |(days, _)| days).trim_end_matches(['之', '以', ' ']);
        let number = ["天", "日", "周", "星期", "礼拜", "月"].iter().find_map(|unit| days.strip_suffix(unit)).unwrap_or_default();
        number.trim_end_matches([' ', '个', '工', '作']).ends_with(digit)
    })
}

/// Whether `text` has something so many minutes or hours ahead: `提前五分钟叫我`, `开始前半小时提醒我`.
fn minutes_ahead(text: &str) -> bool {
    text.split('前').skip(1).any(|then| {
        let then: String = then.chars().filter(|c| !c.is_whitespace()).take(6).collect();
        ["分钟", "小时", "钟头", "刻钟"].iter().any(|unit| then.contains(unit))
    })
}

/// Whether task `t` as a model wrote it has the tag `tag`.
fn tagged(t: &Value, tag: &Tag) -> bool {
    let tags = t["tags"].as_array().into_iter().flatten().filter_map(Value::as_str);
    tags.map(|t| t.trim_start_matches(['#', '＃'])).any(|t| t == tag.as_str())
}

/// What `text` says is to be done if something, `写个脚本` of `能的话写个脚本`: with what comes after, where that is said on its own.
fn conditional(text: &str) -> impl Iterator<Item = &str> {
    let clauses: Vec<&str> = text.split(CLAUSE_ENDS).collect();
    (0..clauses.len()).filter_map(move |i| {
        let of = ["的话", "不行就", "否则", "如果", "要是"].iter().find_map(|w| Some(clauses[i].split_once(w)?.1.trim()))?;
        if of.chars().count() > 1 { Some(of) } else { clauses.get(i + 1).map(|next| next.trim()) }
    })
}

/// Whether `text` has a word of `of`, any two characters of it next to each other.
fn overlaps(of: &str, text: &str) -> bool {
    of.chars().zip(of.chars().skip(1)).any(|(a, b)| text.contains(&format!("{a}{b}")))
}

/// Whether nothing is given, an empty list too.
fn unset(value: &Value) -> bool {
    value.is_null() || value.as_array().is_some_and(Vec::is_empty)
}

/// Does `f` to a field's value, or to each where it is a list.
fn each(value: Option<&mut Value>, mut f: impl FnMut(&mut Value)) {
    match value {
        Some(Value::Array(all)) => all.iter_mut().for_each(f),
        Some(one) => f(one),
        None => {}
    }
}

/// The shift `text` says, as a repeat is written: `做二休二` as `2on2off`, `上 14 天休 14 天` as `14on14off`; none of several, which
/// may be others', nor beside one it can't read.
fn shift_of(text: &str) -> Option<String> {
    let text: String = text.chars().filter(|c| !c.is_whitespace() && !"天班息".contains(*c)).collect();
    let days = |s: &str| if s == "两" { Some(2) } else { number(s) };
    let mut shifts = BTreeSet::new();
    for (i, off) in text.match_indices(['休', '歇']) {
        let after = &text[i + off.len()..];
        let off = &after[..after.find(|c| !digit(c)).unwrap_or(after.len())];
        // 休息, 单休.
        if off.is_empty() {
            continue;
        }
        let before = text[..i].trim_end_matches(digit);
        let on = before.ends_with(['做', '上']).then(|| days(&text[before.len()..i])).flatten();
        shifts.insert(format!("{}on{}off", on?, days(off)?));
    }
    if shifts.len() == 1 { shifts.pop_first() } else { None }
}

/// The reminders a model wrote as `remind`, several in one, `1h, 30m`, each on its own.
fn listed(remind: Value) -> Vec<Value> {
    let all = match remind {
        Value::Array(all) => all,
        one => vec![one],
    };
    let split = |r: Value| match r.as_str() {
        Some(several) => several.split([',', '，']).map(str::trim).filter(|r| !r.is_empty()).map(Value::from).collect(),
        None => vec![r],
    };
    all.into_iter().flat_map(split).collect()
}

/// The time of `due` as typed, `2026-12-21 00:00`, where it is one of the day.
fn clock(due: &str) -> Option<Time> {
    Time::try_from(due.split_once(' ')?.1.trim().to_owned()).ok()
}

fn text(fields: &Map<String, Value>, field: &str) -> String {
    fields.get(field).and_then(Value::as_str).unwrap_or_default().trim().to_owned()
}

fn date(s: &str) -> Option<Date> {
    Date::try_from(s.trim().to_owned()).ok()
}

/// A repeat as written, `2w:1,3`, taken apart: `2` and `w:1,3`.
fn every(repeat: &str) -> (i64, &str) {
    let (every, unit) = repeat.split_at(repeat.find(|c: char| !c.is_ascii_digit()).unwrap_or(repeat.len()));
    (every.parse().unwrap_or(1), unit)
}

/// In how many days a repeat as written comes round, at the least: one for those on days of their own, `workdays`.
fn round(repeat: &str) -> i64 {
    let (every, unit) = every(repeat);
    every
        * [("w:", 7), ("m:", 28), ("lm:", 28), ("w", 7), ("m", 28), ("y", 365)]
            .iter()
            .find(|(u, _)| unit == *u || u.ends_with(':') && unit.starts_with(u))
            .map_or(1, |(_, days)| *days)
}

/// Whether `title` may be of something `said`: a third of its Chinese characters at least are.
fn is_from(title: &str, said: &str) -> bool {
    shared(title, said) >= 1.0 / 3.0
}

/// How much of `text` is in `said`, by its Chinese characters: all of it, where it has hardly any.
pub fn shared(text: &str, said: &str) -> f64 {
    let han: Vec<char> = text.chars().filter(|c| is_han(*c)).collect();
    if han.len() < 2 { 1.0 } else { han.iter().filter(|c| said.contains(**c)).count() as f64 / han.len() as f64 }
}

/// Whether `text` says `title` over again, give or take a character: by their Chinese characters, and the words and numbers besides.
pub fn says_again(text: &str, title: &str) -> bool {
    let parts = |s: &str| {
        let mut parts: Vec<String> = Vec::new();
        let mut within = false;
        for c in s.chars().flat_map(char::to_lowercase) {
            match parts.last_mut().filter(|_| within && !is_han(c)) {
                Some(word) if c.is_alphanumeric() => word.push(c),
                _ if c.is_alphanumeric() => parts.push(c.into()),
                _ => {}
            }
            within = c.is_alphanumeric() && !is_han(c);
        }
        parts
    };
    let (text, title) = (parts(text), parts(title));
    let among = |a: &[String], b: &[String]| a.iter().filter(|x| b.contains(x)).count() as f64 / a.len() as f64;
    among(&text, &title) >= 0.95 && among(&title, &text) >= 0.8
}

/// How a big and a small week in turn are written by what `text` says this one is: not where it says both, of several people's.
fn this_week(text: &str) -> Option<&'static str> {
    let text = text.replace("星期", "周").replace(['个', '是'], "");
    let says = |words: [&str; 3]| words.iter().any(|w| text.contains(w));
    match (says(["这周小周", "本周小周", "下周大周"]), says(["这周大周", "本周大周", "下周小周"])) {
        (true, false) => Some("smallweek"),
        (false, true) => Some("bigweek"),
        _ => None,
    }
}

impl Picked {
    /// Of a day as the model is given it, `2026-11-30 星期一 14:00-15:30`.
    pub(super) fn of(day: &str) -> Self {
        let mut words = day.split_whitespace();
        let day = Date::try_from(words.next().unwrap_or_default().to_owned()).expect("a day picked");
        Picked { day, clock: words.nth(1).map(str::to_owned) }
    }

    /// Completes the due date of a task to do once: the text's day and time where it gives them, what was picked where not.
    /// One it can only be done from keeps no due date earlier than that.
    fn fill(&self, fields: &mut Map<String, Value>, says_day: bool) {
        let given = |field: &str| fields.get(field).is_some_and(|v| !matches!(v, Value::Null | Value::Bool(false)));
        if ["done", "due_after", "repeat"].into_iter().any(given) {
            return;
        }
        let mut due = text(fields, "due");
        if !says_day {
            // The model's own, today for the most part.
            due = due.split_whitespace().filter(|w| Date::try_from((*w).to_owned()).is_err()).collect::<Vec<_>>().join(" ");
        }
        let day = self.day.as_str();
        let typed = match (due.split_once(':').map(|(before, _)| before), &self.clock) {
            _ if due.is_empty() => {
                let typed = self.clock.as_ref().map_or_else(|| day.to_owned(), |clock| format!("{day} {clock}"));
                if later(&text(fields, "start"), &typed) {
                    return;
                }
                typed
            }
            (Some(hour), _) if hour.len() <= 2 => {
                let at = |s: &str| Time::try_from(s.trim().to_owned()).ok();
                match due.split_once(['-', '–']).and_then(|(from, to)| at(from).zip(at(to))) {
                    Some((from, to)) if to <= from => format!("{day} {} - {} {}", from.as_str(), self.day.plus(1).as_str(), to.as_str()),
                    _ => format!("{day} {due}"),
                }
            }
            (None, Some(clock)) if DueText::try_from(due.clone()).is_ok_and(|d| d.from.is_none()) => format!("{due} {clock}"),
            _ => return,
        };
        fields.insert("due".into(), typed.into());
    }
}

/// Whether `start` is after `due`, both as typed: by the clock only where both have one. A lunar day may be.
fn later(start: &str, due: &str) -> bool {
    let (from, to) = (start.split_whitespace().collect::<Vec<_>>(), due.split_whitespace().collect::<Vec<_>>());
    let both = from.len().min(to.len());
    from[..both] > to[..both]
}

/// `s`, a date, a span or so many days as typed, without its times: `2026-12-21 14:00-15:00` is `2026-12-21`.
fn dated(s: &str) -> String {
    let mut out = String::new();
    for word in s.split_whitespace() {
        // `14:00-15:00` too.
        let word = word.split_once(':').map_or(word, |(before, _)| before.trim_end_matches(|c: char| c.is_ascii_digit()));
        if !word.is_empty() {
            out.push_str(if out.is_empty() { "" } else { " " });
            out.push_str(word);
        }
    }
    out.trim_end_matches([' ', '-', '–']).to_owned()
}

/// A reminder of one with no span as a model wrote it, by the only time there is: `from 5m` as `5m`.
fn at_due(remind: &mut Value) {
    let by = |r: &str| ["from ", "end "].iter().find_map(|by| r.trim().strip_prefix(by).map(str::to_owned));
    if let Some(r) = remind.as_str().and_then(by) {
        *remind = r.into();
    }
}

/// A reminder of a span as a model wrote it, by the span's start unless it says otherwise: `30m` as `from 30m`, `end 30m` as `30m`.
fn from_start(remind: &mut Value) {
    let said = match &*remind {
        Value::Number(n) => format!("{n}m"),
        Value::String(s) => s.trim().to_owned(),
        _ => return,
    };
    let other = ["from", "start"].iter().any(|w| said.starts_with(w)) || said.get(..10).and_then(date).is_some();
    *remind = match said.strip_prefix("end") {
        Some(rest) => rest.trim().into(),
        None if other => said.into(),
        None => format!("from {said}").into(),
    };
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn says(text: &str) -> Says {
        Says::of(&json!({ "text": text, "local_time": "2026-11-04 16:30 星期三" }))
    }

    fn held(says: Says, mut fields: Value) -> Value {
        says.hold(fields.as_object_mut().unwrap(), true);
        fields
    }

    #[test]
    fn what_the_tasks_may_have_wrong_is_doubted() {
        let doubts = |text: &str, tasks: Value| says(text).doubts(tasks.as_array().unwrap());
        for (text, wrong, right) in [
            ("周六买菜", json!({ "title": "买菜" }), json!({ "title": "买菜", "due": "2026-11-07" })),
            ("下周一起报名", json!({ "title": "报名", "start": "2026-11-10" }), json!({ "title": "报名", "start": "2026-11-09" })),
            ("15 号交房租", json!({ "title": "交房租" }), json!({ "title": "交房租", "due": "2026-11-15" })),
            ("等 11 月底开营", json!({ "title": "等开营" }), json!({ "title": "等开营", "start": "2026-11-30" })),
            ("1 月 17 号交论文", json!({ "title": "交论文", "due": "2026-01-17" }), json!({ "title": "交论文", "due": "2027-01-17" })),
            (
                "每周三下午三点开会",
                json!({ "title": "开会", "due": "2026-11-11", "repeat": "1w" }),
                json!({ "title": "开会", "due": "2026-11-11 15:00", "repeat": "1w" }),
            ),
            (
                "升级 Node（参考 https://example.com/node-22），再跑 pnpm install --no-frozen-lockfile",
                json!({ "title": "升级 Node，重新生成 lockfile" }),
                json!({ "title": "升级 Node", "description": "参考 https://example.com/node-22\n```\npnpm install --no-frozen-lockfile\n```" }),
            ),
            (
                "周五第 3、4 节高数小测",
                json!({ "title": "高数小测（第 3、4 节）", "due": "2026-11-06 10:00-11:40" }),
                json!({ "title": "高数小测（第 3、4 节）", "due": "2026-11-06" }),
            ),
            (
                "签完合同三天内付款",
                json!({ "title": "付款", "due_after": "3d" }),
                json!({ "title": "付款", "due_after": "3d", "requires": [7] }),
            ),
            (
                "明天三点取快递，提前半小时提醒我",
                json!({ "title": "取快递", "due": "2026-11-05 15:00" }),
                json!({ "title": "取快递", "due": "2026-11-05 15:00", "remind": "30m" }),
            ),
            (
                "每个工作日写日报",
                json!({ "title": "每个工作日写日报" }),
                json!({ "title": "写日报", "due": "2026-11-04", "repeat": "workdays" }),
            ),
            ("除夕吃年夜饭", json!({ "title": "吃年夜饭", "due": "农历十月十八" }), json!({ "title": "吃年夜饭", "due": "农历除夕" })),
            (
                "每月最后一个周五开月会",
                json!({ "title": "开月会", "due": "2026-11-27", "repeat": "1y:-1fr" }),
                json!({ "title": "开月会", "due": "2026-11-27", "repeat": "1m:-1fr" }),
            ),
            ("正月十五看花灯", json!({ "title": "看花灯" }), json!({ "title": "看花灯", "due": "农历正月十五" })),
            (
                "明天下午三点提醒我取快递",
                json!({ "title": "取快递", "due": "2026-11-05 15:00", "remind": "10m" }),
                json!({ "title": "取快递", "due": "2026-11-05 15:00", "remind": 0 }),
            ),
            ("嗯那个周报要精简", json!({ "title": "精简周报", "description": "嗯那个周报要精简" }), json!({ "title": "精简周报" })),
            ("把 CI 修好：先升 Node", json!({ "title": "升级 Node" }), json!({ "title": "升级 Node，修好 ci" })),
            (
                "周五两点到四点考试，结束前 15 分钟提醒我检查一下答案",
                json!({ "title": "考试", "due": "2026-11-06 14:00-16:00", "remind": "end 15m" }),
                json!({ "title": "考试", "description": "结束前检查答案", "due": "2026-11-06 14:00-16:00", "remind": "end 15m" }),
            ),
            (
                "提醒我明天下午三点开会",
                json!({ "title": "整理桌面", "due": "2026-11-05 15:00", "remind": 0 }),
                json!({ "title": "开会", "due": "2026-11-05 15:00", "remind": 0 }),
            ),
            ("给房东打电话 13800001111", json!({ "title": "给房东打电话" }), json!({ "title": "给房东打电话：13800001111" })),
            (
                "明天取快递",
                json!({ "title": "给小王发消息确认明天的会议", "due": "2026-11-05" }),
                json!({ "title": "取快递", "due": "2026-11-05" }),
            ),
            ("洗车、取快递、去银行", json!({ "title": "洗车、取快递、去银行" }), json!({ "title": "买洗车液、牛奶" })),
            (
                "每天背单词，到 12 月 19 号为止",
                json!({ "title": "背单词", "due": "2026-11-04", "repeat": "1d" }),
                json!({ "title": "背单词", "due": "2026-11-04", "repeat": "1d", "repeat_until": "2026-12-19" }),
            ),
            (
                "12 月 20 号考试，之前每天背单词",
                json!({ "title": "背单词", "due": "2026-12-20", "repeat": "1d" }),
                json!({ "title": "背单词", "due": "2026-11-04", "repeat": "1d", "repeat_until": "2026-12-19" }),
            ),
            (
                "让运维把日志清理改成每天自动跑",
                json!({ "title": "让运维把日志清理改成每天自动运行", "due": "2026-11-04", "repeat": "1d" }),
                json!({ "title": "让运维把日志清理改成每天自动运行" }),
            ),
            (
                "明天零点开抢，23:55 提醒我",
                json!({ "title": "抢票", "due": "2026-11-05 00:00", "remind": "23:55" }),
                json!({ "title": "抢票", "due": "2026-11-05 00:00", "remind": "1d 23:55" }),
            ),
            (
                "我们大小周，这周是小周，上班日打卡",
                json!({ "title": "打卡", "due": "2026-11-04", "repeat": "workdays" }),
                json!({ "title": "打卡", "due": "2026-11-04", "repeat": "smallweek" }),
            ),
            ("下周的周五交报告", json!({ "title": "交报告", "due": "2026-11-06" }), json!({ "title": "交报告", "due": "2026-11-13" })),
            (
                "发票开出来以后一周内寄给客户",
                json!({ "title": "把发票寄给客户", "due": "2026-11-11" }),
                json!({ "title": "把发票寄给客户", "due_after": "7d", "requires": [3] }),
            ),
            (
                "确认能不能导出，能的话写个脚本",
                json!({ "title": "确认能否导出" }),
                json!({ "title": "确认能否导出", "description": "能则编写脚本导出" }),
            ),
            ("组会", json!({ "title": "组会", "description": "待确认具体安排" }), json!({ "title": "组会" })),
            (
                "双十一零点抢空调，提前五分钟叫我",
                json!({ "title": "抢空调", "due": "2026-11-11", "remind": "23:55" }),
                json!({ "title": "抢空调", "due": "2026-11-11 00:00", "remind": "5m" }),
            ),
            (
                "周四两点到四点面试，开始前半小时提醒我",
                json!({ "title": "面试", "due": "2026-11-05 14:00-16:00", "remind": "12:30" }),
                json!({ "title": "面试", "due": "2026-11-05 14:00-16:00", "remind": "30m" }),
            ),
            (
                "每天早上七点跑步",
                json!({ "title": "跑步", "description": "每天早上七点跑步", "due": "2026-11-05 07:00", "repeat": "1d" }),
                json!({ "title": "跑步", "due": "2026-11-05 07:00", "repeat": "1d" }),
            ),
            ("灯泡坏了，记得买个新的", json!({ "title": "修灯" }), json!({ "title": "买新灯泡", "description": "原来的坏了，买个新的" })),
            (
                "每周一周三健身，跳两个星期",
                json!({ "title": "健身", "due": "2026-11-04", "repeat": "1w:1,3" }),
                json!({ "title": "健身", "due": "2026-11-04", "repeat": "1w:1,3", "repeat_until": "2026-11-17" }),
            ),
        ] {
            assert_ne!(doubts(text, json!([wrong])), Vec::<String>::new(), "{text}");
            assert_eq!(doubts(text, json!([right])), Vec::<String>::new(), "{text}");
        }
        for (one, other, count) in [("取快递", "取快递", 1), ("撰写并提交论文", "提交论文", 1), ("写论文", "买论文纸", 0)]
        {
            let both = json!([{ "title": one, "due": "2026-11-05" }, { "title": other, "due": "2026-11-05" }]);
            assert_eq!(doubts(&format!("明天{one}，{other}"), both).len(), count, "{one}, {other}");
        }
        let shared =
            Says::of(&json!({ "text": "小李订场地，我来写主持稿", "people": [{ "username": "junie", "me": true }, { "username": "li" }] }));
        for (by, count) in [(json!(null), 1), (json!(["junie"]), 0)] {
            let tasks = [json!({ "title": "订场地", "assign": ["li"] }), json!({ "title": "写主持稿", "assign": by })];
            assert_eq!(shared.doubts(&tasks).len(), count);
        }
        // Nothing in these to be kept to the letter, or that a machine can tell of.
        for text in ["2026-12-20 交 PPT", "ddl 是 11:59 pm，交 PPT", "交 PPT, follow-up"] {
            assert_eq!(doubts(text, json!([{ "title": "交 PPT", "due": "2026-12-20 23:59" }])), Vec::<String>::new(), "{text}");
        }
    }

    #[test]
    fn what_a_text_doesnt_say_is_taken_out() {
        assert_eq!(
            held(
                says("最后一个周五下午开月会"),
                json!({ "title": "开月会", "due": "2026-11-27 14:00", "repeat": "1m:-1fr", "repeat_until": "2027-11-26", "remind": 0 })
            ),
            json!({ "title": "开月会", "due": "2026-11-27", "repeat": "1m:-1fr" })
        );
        for (due, dated) in [
            ("2026-12-21 14:00-15:00", "2026-12-21"),
            ("2026-12-21 22:00 - 2026-12-22 02:00", "2026-12-21 - 2026-12-22"),
            ("农历腊月三十 20:00", "农历腊月三十"),
            ("2026-12-21", "2026-12-21"),
        ] {
            assert_eq!(held(says("开会"), json!({ "due": due }))["due"], dated);
        }
        assert_eq!(held(says("开会"), json!({ "due_after": "3d 18:00" }))["due_after"], "3d");
        assert_eq!(
            held(says("提前一天提醒我开会"), json!({ "remind": ["1d 00:00", "2026-12-24 00:00", "start 0"] }))["remind"],
            json!(["1d", "2026-12-24 09:00", "start 0"])
        );
        let days = json!({ "due": "农历八月十五", "remind": ["农历八月十四", "2026-09-24"] });
        assert_eq!(held(says("中秋前一天提醒我"), days)["remind"], json!(["农历八月十四 09:00", "2026-09-24 09:00"]));
        for text in ["两小时后提醒我关火", "两个钟头后提醒我关火"] {
            assert_eq!(held(says(text), json!({ "due": "2026-11-04 18:30" }))["due"], "2026-11-04 18:30", "{text}");
        }
        for (text, written, until) in [
            (
                "大小周，这周是小周，上班日填工时表",
                json!({ "due": "2026-11-04", "repeat": "smallweek", "repeat_until": "2026-11-04" }),
                Value::Null,
            ),
            (
                "从下周开始，每周三和导师碰进度，这周先不碰",
                json!({ "due": "2026-11-11", "repeat": "1w", "repeat_until": "2026-11-13" }),
                Value::Null,
            ),
            ("这学期的周三上课", json!({ "due": "2026-11-04", "repeat": "1w", "repeat_until": "2027-01-13" }), json!("2027-01-13")),
            ("这个月周五都要开会", json!({ "due": "2026-11-27", "repeat": "1w:5", "repeat_until": "2026-11-30" }), json!("2026-11-30")),
            (
                "每周三上课，到 11 月 13 号",
                json!({ "due": "2026-11-11", "repeat": "1w", "repeat_until": "2026-11-13" }),
                json!("2026-11-13"),
            ),
        ] {
            assert_eq!(held(says(text), written)["repeat_until"], until, "{text}");
        }
        // Of the one thing, at the time it is due; and the day before, as said, though it was reckoned out.
        assert_eq!(
            held(says("两小时后提醒我关火"), json!({ "due": "2026-11-04 18:30" })),
            json!({ "due": "2026-11-04 18:30", "remind": 0 })
        );
        for text in ["两小时后关火", "两小时后关火，不用提醒我"] {
            assert_eq!(held(says(text), json!({ "due": "2026-11-04 18:30" })), json!({ "due": "2026-11-04 18:30" }), "{text}");
        }
        assert_eq!(
            held(says("17 号下午四点半去复查，前一天晚上八点提醒我"), json!({ "due": "2026-11-17 16:30", "remind": ["2026-11-16 20:00"] }))
                ["remind"],
            "1d 20:00"
        );
        // Neither of these: of another thing, or at another time.
        for (text, fields) in [
            ("明天下午三点开会，早上八点提醒我准备资料", json!({ "due": "2026-11-05 15:00" })),
            ("明天下午三点开会，晚上提醒我写纪要", json!({ "due": "2026-11-05 15:00" })),
            (
                "11 月 6 日 16 点复核前一天的日志，11 月 5 日 20 点提醒我",
                json!({ "due": "2026-11-06 16:00", "remind": "2026-11-05 20:00" }),
            ),
            ("11 月 5 日 20 点提醒我 6 日 16 点复核前一天的日志", json!({ "due": "2026-11-06 16:00", "remind": "2026-11-05 20:00" })),
            ("每天定时做饭", json!({ "title": "做饭", "due": "2026-11-04", "repeat": "1d" })),
            ("每天自动提醒我写日报", json!({ "title": "写日报", "due": "2026-11-04", "repeat": "1d" })),
            ("每周自动扣费前看一下余额", json!({ "title": "看余额", "due": "2026-11-04", "repeat": "1w" })),
            ("每天自动备份完检查一下结果", json!({ "title": "检查备份结果", "due": "2026-11-04", "repeat": "1d" })),
            ("写个脚本每天自动备份完检查一下结果", json!({ "title": "检查备份结果", "due": "2026-11-04", "repeat": "1d" })),
            ("写个脚本每天自动备份，备份后都要我检查结果", json!({ "title": "检查备份结果", "due": "2026-11-04", "repeat": "1d" })),
            ("核对每天自动生成的报表", json!({ "title": "核对报表", "due": "2026-11-04", "repeat": "1d" })),
        ] {
            assert_eq!(held(says(text), fields.clone()), fields, "{text}");
        }
        for text in ["明天下午三点提醒我开会", "明天下午三点开会，到时候提醒我", "明天下午三点开会，记得提醒我一下"]
        {
            for written in [json!({ "due": "2026-11-05 15:00" }), json!({ "due": "2026-11-05 15:00", "remind": [] })] {
                assert_eq!(held(says(text), written)["remind"], 0, "{text}");
            }
        }
        // Of several, which it is said of isn't told.
        let mut meeting = json!({ "title": "开会", "due": "2026-11-07", "remind": "2026-11-06 20:00" });
        says("6 号交报告，前一天提醒我；7 号开会，6 号晚上八点提醒我").hold(meeting.as_object_mut().unwrap(), false);
        assert_eq!(meeting["remind"], "2026-11-06 20:00");
        // As quick add takes them.
        for (text, tags) in [
            ("#宝宝 周六打疫苗，见 #3", json!(["宝宝"])),
            ("#Work 买菜", json!(["Work"])),
            ("阅读《C#入门》第一章", json!(null)),
            ("看完 https://example.com/文档#安装", json!(null)),
        ] {
            assert_eq!(held(says(text), json!({ "title": "看" }))["tags"], tags, "{text}");
        }
        let doubted = |tags: Value| {
            says("#出门 买菜，取快递").doubts(&[json!({ "title": "买菜", "tags": tags }), json!({ "title": "取快递" })]).len()
        };
        assert_eq!([doubted(json!(null)), doubted(json!(["#出门"]))], [1, 0]);
        // What a script does every day, no one does.
        let script = json!({ "title": "写脚本每天自动备份", "due": "2026-11-04", "repeat": "1d" });
        assert_eq!(held(says("写个脚本每天自动备份"), script.clone()), json!({ "title": "写脚本每天自动备份" }));
        assert_eq!(held(says("周三前写个脚本每天自动备份"), script)["due"], "2026-11-04");
        let mut script = json!({ "title": "写每周自动备份的脚本", "due": "2026-11-04", "repeat": "1w" });
        says("确认能不能导出，能的话写个脚本每周自动备份一次").hold(script.as_object_mut().unwrap(), false);
        assert_eq!(script, json!({ "title": "写每周自动备份的脚本" }));
        let merged = json!({ "title": "确认能否导出，能则写脚本备份", "due": "2026-11-04", "repeat": "1w" });
        assert_eq!(held(says("确认能不能导出，能的话写个脚本每周自动备份一次"), merged)["repeat"], Value::Null);
        // Of which day one later than it is due is, or who does it each week, a machine can't tell.
        for (text, fields) in [
            ("明天上午九点交报告，晚上八点提醒我确认收件", json!({ "due": "2026-11-05 09:00", "remind": "20:00" })),
            ("明天凌晨三点迁移，早上八点提醒我检查监控", json!({ "due": "2026-11-05 03:00", "remind": "08:00" })),
            ("每周五编写每周例会的演示脚本", json!({ "title": "编写每周例会的演示脚本", "due": "2026-11-06", "repeat": "1w" })),
            ("每周五写一个自动化脚本练习", json!({ "title": "编写自动化脚本练习", "due": "2026-11-06", "repeat": "1w" })),
            ("每周五写每周自动备份的运行报告", json!({ "title": "写每周自动备份的运行报告", "due": "2026-11-06", "repeat": "1w" })),
        ] {
            assert_eq!(held(says(text), fields.clone()), fields, "{text}");
        }
        assert_eq!(
            held(says("提前一天和两天提醒我交报告"), json!({ "due": "2026-11-20", "remind": "1d, 2d" }))["remind"],
            json!(["1d", "2d"])
        );
        let until = json!({ "due": "2026-11-04", "repeat": "1d", "repeat_until": "2026-12-03" });
        for text in [
            "每天背单词，做 30 天",
            "每天跑步，跑两星期",
            "每天吃药，吃半个月",
            "这个月每天跑步",
            "这个月，每天跑步",
            "这个月 天天跑步",
            "整个假期我都要每天跑步",
            "每周三上课，共 8 次",
            "每周三上课，上 8 节",
        ] {
            assert_eq!(held(says(text), until.clone()), until, "{text}");
        }
        assert_eq!(held(Says::any(), json!({ "due": "2026-11-27 14:00", "remind": 0 })), json!({ "due": "2026-11-27 14:00", "remind": 0 }));
    }

    #[test]
    fn a_repeat_is_as_it_can_only_be_meant() {
        let repeat = |due: &str, repeat: &str| {
            let v = held(Says::any(), json!({ "due": due, "repeat": repeat }));
            [&v["due"], &v["repeat"], &v["repeat_until"]].map(|v| v.as_str().unwrap_or_default().to_owned())
        };
        assert_eq!(repeat("农历八月十五", "1y"), ["农历八月十五", "1ly", ""]);
        assert_eq!(repeat("农历初一", "1m"), ["农历初一", "1lm:1", ""]);
        assert_eq!(repeat("农历初一", "1lm:1,15"), ["农历初一", "1lm:1,15", ""]);
        assert_eq!(repeat("2026-09-25", "1y"), ["2026-09-25", "1y", ""]);
        assert_eq!(held(Says::any(), json!({ "start": "2026-11-05", "due": "2026-11-05 07:00", "repeat": "1d" }))["start"], Value::Null);
        // On each day of a span, not all of it each day; three days of every week are.
        assert_eq!(repeat("2026-11-04 - 2026-12-19", "1d"), ["2026-11-04", "1d", "2026-12-19"]);
        assert_eq!(repeat("2026-11-04 - 2026-12-19", "workdays"), ["2026-11-04", "workdays", "2026-12-19"]);
        assert_eq!(repeat("2026-11-06 - 2026-11-08", "1w"), ["2026-11-06 - 2026-11-08", "1w", ""]);
        let week = |text: &str| held(says(text), json!({ "due": "2026-11-04", "repeat": "bigweek" }))["repeat"].clone();
        assert_eq!(week("我们是大小周，这周是小周，上班日打卡"), "smallweek");
        assert_eq!(week("我们是大小周，下周小周，上班日打卡"), "bigweek");
        assert_eq!(week("我们是大小周，上班日打卡"), "bigweek");
        assert_eq!(week("小王大小周，这周小周，上班日巡检；小李大小周，这周大周，上班日盘点"), "bigweek");
        let small = |repeat: &str| {
            held(says("大小周，这周是小周，上班日打卡；另外每两周周日整理账单"), json!({ "repeat": repeat }))["repeat"].clone()
        };
        for written in ["bigweek", "bigweek,smallweek", "2w:1,2,3,4,5/1,2,3,4,5,6", "2w:1,2,3,4,5,6/1,2,3,4,5-holidays"] {
            assert_eq!(small(written), "smallweek", "{written}");
        }
        for other in ["2w:7", "2w:1,2,3,4,5", "2w:1,2,3,4,5/2,3,4,5,6"] {
            assert_eq!(small(other), other);
        }
        for (text, written, meant) in [
            ("做一休一，明天开始", "2on2off@2026-11-05", "1on1off@2026-11-05"),
            ("上 4 天班休 2 天，休息日不打卡", "4on4off", "4on2off"),
            ("做十四天休十四天", "4on4off", "14on14off"),
            // Another's, which it can or can't read.
            ("小王做二休二巡检，小李做五休二盘点", "5on2off", "5on2off"),
            ("小王做二休二巡检，小李干 14 天休 14 天盘点", "14on14off", "14on14off"),
        ] {
            assert_eq!(held(says(text), json!({ "repeat": written }))["repeat"], meant, "{text}");
        }
    }

    #[test]
    fn what_a_text_leaves_open_is_as_picked_in_the_calendar() {
        let due = |picked: &str, text: &str, fields: Value| {
            held(Says::of(&json!({ "text": text, "day": picked })), fields)["due"].as_str().map(str::to_owned)
        };
        const DAY: &str = "2026-11-30 星期一";
        const HOUR: &str = "2026-11-30 星期一 13:00";
        const HOURS: &str = "2026-11-30 星期一 14:00-15:30";
        for (picked, text, written, want) in [
            // As the prompt has it write them.
            (DAY, "买打印纸", json!({}), Some("2026-11-30")),
            (HOUR, "给自行车打气", json!({}), Some("2026-11-30 13:00")),
            (HOURS, "组会", json!({}), Some("2026-11-30 14:00-15:30")),
            (HOUR, "下午两点去修眼镜", json!({ "due": "14:00" }), Some("2026-11-30 14:00")),
            (DAY, "下午 2 点到 3 点开评审会", json!({ "due": "14:00-15:00" }), Some("2026-11-30 14:00-15:00")),
            (DAY, "晚上 10 点到 2 点值班", json!({ "due": "22:00-02:00" }), Some("2026-11-30 22:00 - 2026-12-01 02:00")),
            (DAY, "明天还书", json!({ "due": "2026-11-05" }), Some("2026-11-05")),
            (HOUR, "周五前寄发票", json!({ "due": "2026-11-06" }), Some("2026-11-06 13:00")),
            (HOURS, "周五去看牙", json!({ "due": "2026-11-06" }), Some("2026-11-06 14:00-15:30")),
            (HOUR, "12 月 1 号上午九点还书", json!({ "due": "2026-12-01 09:00" }), Some("2026-12-01 09:00")),
            (HOUR, "12.21-12.23 去上海出差", json!({ "due": "2026-12-21 - 2026-12-23" }), Some("2026-12-21 - 2026-12-23")),
            (HOUR, "两小时后提醒我关火", json!({ "due": "2026-11-04 18:30" }), Some("2026-11-04 18:30")),
            (HOUR, "过半小时提醒我关火", json!({ "due": "2026-11-04 17:00" }), Some("2026-11-04 17:00")),
            (HOUR, "一小时半后提醒我收衣服", json!({ "due": "2026-11-04 18:00" }), Some("2026-11-04 18:00")),
            (HOUR, "加班超过 2 小时要登记", json!({ "due": "2026-11-04" }), Some("2026-11-30 13:00")),
            // Not today, as models have it, where the text gives no day.
            (HOUR, "下午两点去修眼镜", json!({ "due": "2026-11-04 14:00" }), Some("2026-11-30 14:00")),
            (HOUR, "给自行车打气", json!({ "due": "2026-11-04" }), Some("2026-11-30 13:00")),
            (DAY, "下午 2 点到 3 点开评审会", json!({ "due": "2026-11-04 14:00-15:00" }), Some("2026-11-30 14:00-15:00")),
            // What it can only be done from: a due date as picked, but none before that.
            (HOUR, "26 号起才能续签", json!({ "start": "2026-11-26" }), Some("2026-11-30 13:00")),
            (HOUR, "下午三点起才能续签", json!({ "start": "2026-11-30 15:00" }), None),
            (DAY, "12 月 8 号起才能续签", json!({ "start": "2026-12-08" }), None),
            // What has no due date, or one that isn't to be touched.
            (HOUR, "昨天开了组会", json!({ "done": "2026-11-03" }), None),
            (HOUR, "拿到发票后 3 天内报销", json!({ "due_after": "3d" }), None),
            (HOUR, "每天早上七点跑步", json!({ "due": "2026-11-05 07:00", "repeat": "1d" }), Some("2026-11-05 07:00")),
        ] {
            assert_eq!(due(picked, text, written).as_deref(), want, "{picked}: {text}");
        }
    }

    #[test]
    fn an_hour_of_today_that_is_gone_is_the_evenings_still_to_come() {
        let due = |text: &str, due: &str| held(says(text), json!({ "title": "开会", "due": due }))["due"].clone();
        for (text, was, is) in [
            ("今天五点开会", "2026-11-04 05:00", "2026-11-04 17:00"),
            ("今天 5 点到 6 点半开会", "2026-11-04 05:00-06:30", "2026-11-04 17:00-18:30"),
            // Going on.
            ("今天 4 点到 5 点开会", "2026-11-04 04:00-05:00", "2026-11-04 16:00-17:00"),
            // Said to be of the morning, or to the letter; gone in the evening too; another day's.
            ("今天早上五点开会", "2026-11-04 05:00", "2026-11-04 05:00"),
            ("今天 05:00 开会", "2026-11-04 05:00", "2026-11-04 05:00"),
            ("今天三点开会", "2026-11-04 03:00", "2026-11-04 03:00"),
            ("明天五点开会", "2026-11-05 05:00", "2026-11-05 05:00"),
            ("今天开会", "2026-11-04", "2026-11-04"),
        ] {
            assert_eq!(due(text, was), is, "{text}");
        }
    }

    #[test]
    fn a_reminder_of_a_span_is_by_its_start() {
        let remind = |due: &str, remind: Value| held(Says::any(), json!({ "due": due, "remind": remind }))["remind"].clone();
        let span = |r: Value| remind("2026-12-17 14:00-16:00", r);
        assert_eq!(span(json!("30m")), "from 30m");
        assert_eq!(span(json!(30)), "from 30m");
        assert_eq!(span(json!(["1d", "from 0", "end 10m", "2026-12-15 10:00"])), json!(["from 1d", "from 0", "10m", "2026-12-15 10:00"]));
        assert_eq!(span(json!("1h, 30m, end 0")), json!(["from 1h", "from 30m", "0"]));
        assert_eq!(span(json!(["1h, 30m"])), json!(["from 1h", "from 30m"]));
        assert_eq!(remind("2026-12-17 14:00", json!(["30m", "from 5m", "end 0", "start 0"])), json!(["30m", "5m", "0", "start 0"]));
    }
}
