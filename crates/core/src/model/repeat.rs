//! How a task repeats, and the times it was done.

use super::{Date, TaskId};
use crate::holidays::Region;
use crate::tr;
use serde::{Deserialize, Serialize};
use std::num::NonZeroU32;
use ts_rs::TS;

/// A repeating task stays open: done, its due date moves on, until the last time (docs/design/repeat.md#重复).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(try_from = "RepeatFields", into = "RepeatFields")]
#[ts(export, as = "RepeatFields")]
pub struct Repeat {
    pub every: Every,
    pub period: Period,
    pub from: RepeatFrom,
    /// The last day it may fall on, if it ends; not before the due date.
    pub until: Option<Date>,
    /// The day this time was due before it was moved, this time only: the next comes on from it
    /// (docs/design/repeat.md#重复). Counted from the due date only.
    pub moved_from: Option<Date>,
}

impl Repeat {
    /// Why it can't repeat from the due date `date`, if it can't. An undo, setting back the date or
    /// the repeat alone, may come to either.
    pub fn misfit(&self, date: &Date) -> Option<Misfit> {
        if self.until.as_ref().is_some_and(|until| until < date) {
            return Some(Misfit::Late);
        }
        (matches!(self.period, Period::LunarMonth(_)) && date.lunar().is_none()).then_some(Misfit::OffTable)
    }
}

/// Why a repeat can't go from a due date.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misfit {
    /// The date is after the day it repeats until.
    Late,
    /// It goes by the lunar calendar, and the date is outside its table.
    OffTable,
}

impl std::fmt::Display for Misfit {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&match self {
            Misfit::Late => tr!("重复到不能早于截止日期"),
            Misfit::OffTable => tr!("按农历重复的截止日期应在 1900-01-31 到 2101-01-28 之间"),
        })
    }
}

/// What `every` counts: days; weeks, on some days of the week or the due date's; months, on some days
/// of the month or the due date's; lunar months, always on some days of them, the 1st to the 30th. A
/// year is 12 months. Daily and weekly ones may skip the days a region has off (跳过放假). Or every week
/// by a region's public holidays, `Workweek`; or a cycle of `every` days, 2–31, on some days of it (轮班),
/// the first cycle starting on the date.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Period {
    Day(Option<Region>),
    Week(Option<Weekdays>, Option<Region>),
    Month(Option<Monthdays>),
    LunarMonth(Monthdays),
    Legal(Region, Workweek),
    Shift(Monthdays, Date),
}

impl Period {
    pub fn unit(&self) -> RepeatUnit {
        match self {
            Period::Day(_) | Period::Shift(..) => RepeatUnit::Day,
            Period::Week(..) | Period::Legal(..) => RepeatUnit::Week,
            Period::Month(_) | Period::LunarMonth(_) => RepeatUnit::Month,
        }
    }

    /// The region whose days off it skips: a daily or weekly one's that does.
    pub fn skips(&self) -> Option<Region> {
        match self {
            Period::Day(skip) | Period::Week(_, skip) => *skip,
            _ => None,
        }
    }

    /// The region whose days off it goes by, or skips.
    pub fn region(&self) -> Option<Region> {
        match self {
            Period::Legal(region, _) => Some(*region),
            _ => self.skips(),
        }
    }
}

/// The days of a shift of `every` days (轮班) it is on, `days`, each of them 1 to `every`, which is 2–31.
pub fn shift_days(every: Every, days: Vec<u8>) -> Result<Monthdays, String> {
    if !(2..=31).contains(&every.get()) {
        return Err(tr!("轮班应 2–31 天一轮"));
    }
    if days.iter().any(|&d| u32::from(d) > every.get()) {
        return Err(tr!("轮班的第几天应在 1 到一轮的天数之间"));
    }
    Monthdays::try_from(days)
}

/// The days a repeat by a region's public holidays falls on (docs/design/repeat.md#重复): those of a week it has,
/// the days off taken out and the weekend days worked to make up for them put in; or the other way round, for
/// the days of rest.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Workweek {
    /// Monday to Friday: 每个法定工作日.
    Five,
    /// Monday to Saturday: 单休.
    Six,
    /// Saturday and Sunday and the days off: 休息日.
    Rest,
    /// Monday to Saturday one week, Monday to Friday the next: 大小周, the date the Monday of a long one.
    Alternate(Date),
}

impl Workweek {
    /// Its days of the week, as `RepeatFields` has them.
    pub fn days(&self) -> Weekdays {
        match self {
            Workweek::Five => Weekdays::WORKDAYS,
            Workweek::Six | Workweek::Alternate(_) => Weekdays::SIX_DAYS,
            Workweek::Rest => Weekdays::WEEKEND,
        }
    }
}

/// How `Repeat` looks in JSON. Its schema has what `Repeat::try_from` checks too, for plugins' values to be checked
/// by it on the device (apps/web/src/plugins/ops.ts).
#[derive(Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(rename = "RepeatFields")]
#[schemars(extend("allOf" = [
    { "if": { "properties": { "unit": { "const": "week" } } }, "then": { "properties": { "days": { "items": { "maximum": 7 } } } } },
    {
        "if": { "properties": { "lunar": { "const": true } }, "required": ["lunar"] },
        "then": { "properties": { "unit": { "const": "month" }, "days": { "items": { "maximum": 30 } } }, "required": ["days"] }
    },
    {
        "if": { "properties": { "legal": { "const": true } }, "required": ["legal"] },
        "then": {
            "properties": {
                "unit": { "const": "week" },
                "every": { "const": 1 },
                "lunar": { "const": false },
                "skip_holidays": { "const": false },
                "cycle_from": false,
                "days": {
                    "oneOf": [
                        {
                            "items": { "maximum": 5 },
                            "allOf": [
                                { "contains": { "const": 1 } }, { "contains": { "const": 2 } }, { "contains": { "const": 3 } },
                                { "contains": { "const": 4 } }, { "contains": { "const": 5 } }
                            ]
                        },
                        {
                            "items": { "maximum": 6 },
                            "allOf": [
                                { "contains": { "const": 1 } }, { "contains": { "const": 2 } }, { "contains": { "const": 3 } },
                                { "contains": { "const": 4 } }, { "contains": { "const": 5 } }, { "contains": { "const": 6 } }
                            ]
                        },
                        { "items": { "minimum": 6 }, "allOf": [{ "contains": { "const": 6 } }, { "contains": { "const": 7 } }] }
                    ]
                }
            },
            "required": ["days"]
        }
    },
    {
        "if": { "required": ["big_week"] },
        "then": {
            "properties": { "legal": { "const": true }, "days": { "items": { "maximum": 6 }, "contains": { "const": 6 } } },
            "required": ["legal"]
        }
    },
    {
        "if": { "required": ["cycle_from"] },
        "then": {
            "properties": {
                "unit": { "const": "day" },
                "every": { "minimum": 2, "maximum": 31 },
                "lunar": { "const": false },
                "skip_holidays": { "const": false }
            },
            "required": ["days"]
        },
        "else": { "if": { "properties": { "unit": { "const": "day" } } }, "then": { "properties": { "days": false } } }
    },
    {
        "if": { "properties": { "skip_holidays": { "const": true } }, "required": ["skip_holidays"] },
        "then": { "properties": { "unit": { "enum": ["day", "week"] } } }
    },
    {
        "if": { "required": ["region"] },
        "then": {
            "anyOf": [
                { "properties": { "legal": { "const": true } }, "required": ["legal"] },
                { "properties": { "skip_holidays": { "const": true } }, "required": ["skip_holidays"] }
            ]
        }
    },
    { "if": { "required": ["moved_from"] }, "then": { "properties": { "from": { "const": "due" } } } }
]))]
pub struct RepeatFields {
    every: Every,
    unit: RepeatUnit,
    from: RepeatFrom,
    /// A weekly one's days of the week, Monday 1 to Sunday 7, or a monthly one's days of the month,
    /// 1–31, when not just the due date's; a lunar one's always, 1–30; a shift's days of its cycle,
    /// 1 to `every`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    #[schemars(length(min = 1), inner(range(min = 1, max = 31)))]
    days: Option<Vec<u8>>,
    /// Whether a monthly one goes by the lunar calendar.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    lunar: bool,
    /// Whether one every week goes by a region's days off, on `days` 1–5 每个法定工作日, 1–6 单休 or with
    /// `big_week` 大小周, 6 and 7 休息日.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    legal: bool,
    /// A 大小周's Monday of a week with Saturday worked, which every other week has too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    big_week: Option<Date>,
    /// A shift's (轮班): the day its first cycle of `every` days starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    cycle_from: Option<Date>,
    /// Whether a daily or weekly one skips a time falling on a region's day off (跳过放假).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    skip_holidays: bool,
    /// Whose days off, `legal` or `skip_holidays`, when not mainland China's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    region: Option<Region>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    until: Option<Date>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    moved_from: Option<Date>,
}

impl TryFrom<RepeatFields> for Repeat {
    type Error = String;

    fn try_from(f: RepeatFields) -> Result<Self, Self::Error> {
        if f.moved_from.is_some() && f.from == RepeatFrom::Done {
            return Err(tr!("按完成日期重复的事项不支持仅修改本次"));
        }
        if f.region.is_some() && !f.legal && !f.skip_holidays {
            return Err(tr!("仅按放假的重复和跳过放假的可指定地区"));
        }
        if f.big_week.is_some() && !f.legal {
            return Err(tr!("仅“大小周”可指定大周"));
        }
        let region = f.region.unwrap_or(Region::CHINA);
        let period = if f.legal {
            if f.unit != RepeatUnit::Week || f.every.get() != 1 || f.lunar || f.skip_holidays || f.cycle_from.is_some() {
                return Err(tr!("按放假的重复（每个法定工作日、单休、休息日、大小周）只能整体使用，不能自选星期、每隔几周或按农历"));
            }
            let days = f.days.map(Weekdays::try_from).transpose()?;
            Period::Legal(
                region,
                match (days, f.big_week) {
                    (Some(Weekdays::WORKDAYS), None) => Workweek::Five,
                    (Some(Weekdays::SIX_DAYS), None) => Workweek::Six,
                    (Some(Weekdays::WEEKEND), None) => Workweek::Rest,
                    (Some(Weekdays::SIX_DAYS), Some(monday)) if monday.weekday() == 0 => Workweek::Alternate(monday),
                    (Some(Weekdays::SIX_DAYS), Some(_)) => return Err(tr!("大小周的大周应写那一周的周一")),
                    _ => return Err(tr!("按放假的重复的周几应为 1–5（每个法定工作日）、1–6（单休、大小周）或 6、7（休息日）")),
                },
            )
        } else if let Some(start) = f.cycle_from {
            if f.unit != RepeatUnit::Day || f.lunar || f.skip_holidays {
                return Err(tr!("轮班应按天，不按农历、不跳过放假"));
            }
            Period::Shift(shift_days(f.every, f.days.ok_or_else(|| tr!("轮班须选择一轮里的第几天"))?)?, start)
        } else {
            let skip = f.skip_holidays.then_some(region);
            match (f.unit, f.days, f.lunar) {
                (RepeatUnit::Day, Some(_), _) => return Err(tr!("按天重复不能选择星期或日期，轮班须写从哪天算起")),
                (RepeatUnit::Day | RepeatUnit::Week, _, true) => return Err(tr!("仅按月重复可按农历")),
                (RepeatUnit::Month, ..) if f.skip_holidays => return Err(tr!("仅按天、按周的重复可跳过放假")),
                (RepeatUnit::Day, None, false) => Period::Day(skip),
                (RepeatUnit::Week, days, false) => Period::Week(days.map(Weekdays::try_from).transpose()?, skip),
                (RepeatUnit::Month, days, false) => Period::Month(days.map(Monthdays::try_from).transpose()?),
                (RepeatUnit::Month, Some(days), true) => Period::LunarMonth(Monthdays::lunar(days)?),
                (RepeatUnit::Month, None, true) => return Err(tr!("按农历重复须选择日期（初一到三十）")),
            }
        };
        Ok(Repeat { every: f.every, period, from: f.from, until: f.until, moved_from: f.moved_from })
    }
}

impl From<Repeat> for RepeatFields {
    fn from(r: Repeat) -> Self {
        let unit = r.period.unit();
        let skips = r.period.skips();
        let (days, lunar, legal, big_week, cycle_from) = match r.period {
            Period::Day(_) => (None, false, None, None, None),
            Period::Week(days, _) => (days.map(Vec::from), false, None, None, None),
            Period::Month(days) => (days.map(Vec::from), false, None, None, None),
            Period::LunarMonth(days) => (Some(Vec::from(days)), true, None, None, None),
            Period::Legal(region, week) => {
                let big_week = match &week {
                    Workweek::Alternate(monday) => Some(monday.clone()),
                    _ => None,
                };
                (Some(Vec::from(week.days())), false, Some(region), big_week, None)
            }
            Period::Shift(days, start) => (Some(Vec::from(days)), false, None, None, Some(start)),
        };
        RepeatFields {
            every: r.every,
            unit,
            from: r.from,
            days,
            lunar,
            legal: legal.is_some(),
            big_week,
            cycle_from,
            skip_holidays: skips.is_some(),
            region: legal.or(skips).filter(|&r| r != Region::CHINA),
            until: r.until,
            moved_from: r.moved_from,
        }
    }
}

/// How many times a repeating task has been done, and the last day it was, on the device that did
/// it: done, it moves on instead (docs/design/repeat.md#重复).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Completions {
    pub count: NonZeroU32,
    pub last: Date,
}

/// A time of a repeating task: the one due on `due` after it was done `completions` times. The date
/// alone does not tell: done early, from the day it is done, the next can be due on the same day.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Occurrence {
    pub due: Date,
    pub completions: u32,
}

/// A time a repeating task was done (docs/design/repeat.md#重复): the time `due` on a day, `done` on a day, on
/// the device that did it. Each time it was done is kept: `again` is how often that time was done
/// before, 0 the first time.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Completion {
    pub task_id: TaskId,
    pub due: Date,
    pub done: Date,
    // Missing in what was recorded while a time kept only its latest record: the only one.
    #[serde(default)]
    pub again: u32,
    /// No longer counted nor shown, kept so that no later record takes its `again`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub deleted: bool,
}

/// How many units apart the due dates of a repeating task are: 1–365.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(try_from = "u32", into = "u32")]
#[ts(export, type = "number")]
#[schemars(extend("minimum" = 1, "maximum" = 365))]
pub struct Every(u32);

impl Every {
    pub fn get(self) -> u32 {
        self.0
    }
}

impl TryFrom<u32> for Every {
    type Error = String;

    fn try_from(n: u32) -> Result<Self, Self::Error> {
        if (1..=365).contains(&n) { Ok(Every(n)) } else { Err(tr!("重复的间隔应为 1–365")) }
    }
}

impl From<Every> for u32 {
    fn from(e: Every) -> u32 {
        e.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RepeatUnit {
    Day,
    Week,
    Month,
}

/// The days of the week a weekly repeat falls on, at least one: in JSON Monday is 1 and Sunday 7.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Weekdays(u8);

impl Weekdays {
    /// Monday to Friday.
    pub const WORKDAYS: Weekdays = Weekdays(0b001_1111);
    /// Monday to Saturday.
    pub const SIX_DAYS: Weekdays = Weekdays(0b011_1111);
    /// Saturday and Sunday.
    pub const WEEKEND: Weekdays = Weekdays(0b110_0000);

    /// Whether it has the day `i` days after Monday.
    pub fn has(self, i: u32) -> bool {
        self.0 & 1 << i != 0
    }
}

impl TryFrom<Vec<u8>> for Weekdays {
    type Error = String;

    fn try_from(days: Vec<u8>) -> Result<Self, Self::Error> {
        if days.is_empty() || days.iter().any(|d| !(1..=7).contains(d)) {
            return Err(tr!("重复的周几应为 1–7（周一到周日），至少一天"));
        }
        Ok(Weekdays(days.iter().fold(0, |bits, d| bits | 1 << (d - 1))))
    }
}

impl From<Weekdays> for Vec<u8> {
    fn from(w: Weekdays) -> Vec<u8> {
        (1..=7).filter(|&d| w.has(u32::from(d) - 1)).collect()
    }
}

/// The days of the month a monthly repeat falls on, 1–31, at least one. A month without one of them
/// has its last day instead. A shift's days of its cycle too.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Monthdays(u32);

impl Monthdays {
    /// Whether it has the day `d`, 1–31.
    pub fn has(self, d: u32) -> bool {
        self.0 & 1 << (d - 1) != 0
    }
}

impl Monthdays {
    /// The days of a lunar month: 1–30, 初一 to 三十.
    pub fn lunar(days: Vec<u8>) -> Result<Self, String> {
        if days.iter().any(|&d| d > 30) {
            return Err(tr!("农历的几号应为 1–30（初一到三十）"));
        }
        Monthdays::try_from(days)
    }
}

impl TryFrom<Vec<u8>> for Monthdays {
    type Error = String;

    fn try_from(days: Vec<u8>) -> Result<Self, Self::Error> {
        if days.is_empty() || days.iter().any(|d| !(1..=31).contains(d)) {
            return Err(tr!("重复的几号应为 1–31，至少一天"));
        }
        Ok(Monthdays(days.iter().fold(0, |bits, d| bits | 1 << (d - 1))))
    }
}

impl From<Monthdays> for Vec<u8> {
    fn from(m: Monthdays) -> Vec<u8> {
        (1..=31).filter(|&d| m.has(u32::from(d))).collect()
    }
}

/// What the next due date counts from: the one before, keeping to the schedule, or the day it is
/// done.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RepeatFrom {
    Due,
    Done,
}

sql_text_enum!(RepeatUnit { Day = "day", Week = "week", Month = "month" });
sql_text_enum!(RepeatFrom { Due = "due", Done = "done" });

/// Stored as bits, Monday the lowest.
#[cfg(feature = "sql")]
impl rusqlite::types::FromSql for Weekdays {
    fn column_result(v: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        match u8::column_result(v)? {
            bits @ 1..=0b111_1111 => Ok(Weekdays(bits)),
            bits => Err(rusqlite::types::FromSqlError::OutOfRange(bits.into())),
        }
    }
}

#[cfg(feature = "sql")]
impl rusqlite::ToSql for Weekdays {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.0.into())
    }
}

/// Stored as bits, the 1st the lowest.
#[cfg(feature = "sql")]
impl rusqlite::types::FromSql for Monthdays {
    fn column_result(v: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        match u32::column_result(v)? {
            bits @ 1..=0x7fff_ffff => Ok(Monthdays(bits)),
            bits => Err(rusqlite::types::FromSqlError::OutOfRange(bits.into())),
        }
    }
}

#[cfg(feature = "sql")]
impl rusqlite::ToSql for Monthdays {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.0.into())
    }
}

#[cfg(feature = "sql")]
impl rusqlite::types::FromSql for Every {
    fn column_result(v: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        Every::try_from(u32::column_result(v)?).map_err(|e| rusqlite::types::FromSqlError::Other(e.into()))
    }
}

#[cfg(feature = "sql")]
impl rusqlite::ToSql for Every {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.0.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn every_statutory_working_day_is_monday_to_friday_every_week() {
        let workdays = json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true });
        let r = from_value::<Repeat>(workdays.clone()).unwrap();
        assert_eq!((r.period.clone(), to_value(&r).unwrap()), (Period::Legal(Region::CHINA, Workweek::Five), workdays));
        let hong_kong = json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true, "region": "HK" });
        let r = from_value::<Repeat>(hong_kong.clone()).unwrap();
        let hk = Region::try_from("HK".to_owned()).unwrap();
        assert_eq!((r.period.clone(), to_value(&r).unwrap()), (Period::Legal(hk, Workweek::Five), hong_kong));
        for wrong in [
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "region": "HK" }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true, "region": "XX" }),
            json!({ "every": 2, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 3, 5], "legal": true }),
            json!({ "every": 1, "unit": "week", "from": "due", "legal": true }),
            json!({ "every": 1, "unit": "month", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true }),
        ] {
            assert!(from_value::<Repeat>(wrong.clone()).is_err(), "{wrong}");
        }
        // Not written for the others: servers from before it refuse what they don't know.
        let plain = from_value::<Repeat>(json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5] })).unwrap();
        assert_eq!(to_value(plain).unwrap().get("legal"), None);
    }

    #[test]
    fn the_other_kinds_by_days_off_and_shifts_and_skipping_days_off_are_kept_as_written() {
        let monday = || Date::try_from("2026-12-21".to_owned()).unwrap();
        for (written, period) in [
            (
                json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5, 6], "legal": true }),
                Period::Legal(Region::CHINA, Workweek::Six),
            ),
            (
                json!({ "every": 1, "unit": "week", "from": "due", "days": [6, 7], "legal": true }),
                Period::Legal(Region::CHINA, Workweek::Rest),
            ),
            (
                json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5, 6], "legal": true, "big_week": "2026-12-21" }),
                Period::Legal(Region::CHINA, Workweek::Alternate(monday())),
            ),
            (
                json!({ "every": 4, "unit": "day", "from": "due", "days": [1, 2], "cycle_from": "2026-12-21" }),
                Period::Shift(Monthdays::try_from(vec![1, 2]).unwrap(), monday()),
            ),
            (json!({ "every": 1, "unit": "day", "from": "due", "skip_holidays": true }), Period::Day(Some(Region::CHINA))),
            (
                json!({ "every": 2, "unit": "week", "from": "done", "days": [1, 3], "skip_holidays": true, "region": "HK" }),
                Period::Week(Some(Weekdays::try_from(vec![1, 3]).unwrap()), Some(Region::try_from("HK".to_owned()).unwrap())),
            ),
        ] {
            let r = from_value::<Repeat>(written.clone()).unwrap();
            assert_eq!((r.period.clone(), to_value(&r).unwrap()), (period, written));
        }
        for wrong in [
            // Not a Monday.
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5, 6], "legal": true, "big_week": "2026-12-22" }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true, "big_week": "2026-12-21" }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5, 6], "big_week": "2026-12-21" }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 6], "legal": true }),
            json!({ "every": 1, "unit": "week", "from": "due", "days": [1, 2, 3, 4, 5], "legal": true, "skip_holidays": true }),
            // A shift's days past its cycle, a cycle too short or long, or none of its days.
            json!({ "every": 4, "unit": "day", "from": "due", "days": [5], "cycle_from": "2026-12-21" }),
            json!({ "every": 1, "unit": "day", "from": "due", "days": [1], "cycle_from": "2026-12-21" }),
            json!({ "every": 32, "unit": "day", "from": "due", "days": [1], "cycle_from": "2026-12-21" }),
            json!({ "every": 4, "unit": "day", "from": "due", "cycle_from": "2026-12-21" }),
            json!({ "every": 4, "unit": "day", "from": "due", "days": [1, 2] }),
            json!({ "every": 4, "unit": "day", "from": "due", "days": [1, 2], "cycle_from": "2026-12-21", "skip_holidays": true }),
            json!({ "every": 1, "unit": "month", "from": "due", "skip_holidays": true }),
            json!({ "every": 1, "unit": "day", "from": "due", "region": "HK" }),
        ] {
            assert!(from_value::<Repeat>(wrong.clone()).is_err(), "{wrong}");
        }
    }
}
