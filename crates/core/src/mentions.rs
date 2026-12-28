//! Whether what the user wrote is about a plugin, by its name and its keywords (docs/design/plugins/agent.md#关键词): only then
//! is the app's AI asked whether there is something in it for the plugin to do.

use crate::model::{Language, Manifest};

/// Pieces of names that say nothing of a plugin: what the app itself is about, and what most texts have.
const COMMON: [&str; 46] = [
    "事项", "待办", "任务", "提醒", "日历", "文件", "件夹", "标签", "插件", "截止", "重复", "完成", "今天", "明天", "时间", "添加", "整理",
    "管理", "记录", "计划", "工具", "助手", "task", "todo", "reminder", "calendar", "folder", "tag", "plugin", "due", "repeat", "done",
    "today", "daily", "time", "add", "manager", "tracker", "plan", "planner", "tool", "helper", "the", "and", "for", "with",
];

/// Whether `text` has the plugin of manifest `m` in it: its name or a piece of that, or one of its keywords.
pub fn mentions(text: &str, m: &Manifest) -> bool {
    let text = text.to_lowercase();
    let names = [Language::Zh, Language::En].map(|l| m.name.of(l).to_lowercase());
    let keywords = m.agent.iter().flat_map(|a| &a.keywords).flat_map(|k| k.all()).map(str::to_lowercase);
    names.iter().any(|n| has(&text, n) || pieces(n).iter().any(|p| has(&text, p))) || keywords.into_iter().any(|k| has(&text, &k))
}

/// Whether `text` has `word` in it: from the start of a word, one written in letters.
fn has(text: &str, word: &str) -> bool {
    let word = word.trim();
    let within = word.starts_with(|c: char| c.is_ascii_alphanumeric());
    text.match_indices(word).any(|(i, _)| !within || !text[..i].ends_with(|c: char| c.is_ascii_alphanumeric()))
}

/// What of a name in lowercase a text about the plugin may have: every two characters next to each other of what isn't in letters,
/// and each word of what is, but for its plural's `s`.
fn pieces(name: &str) -> Vec<String> {
    let mut pieces = Vec::new();
    for run in name.split(|c: char| !c.is_alphanumeric()) {
        for part in split_letters(run) {
            if part.starts_with(|c: char| c.is_ascii()) {
                let word = part.strip_suffix('s').filter(|w| w.len() > 3).unwrap_or(part);
                pieces.extend((word.len() > 2).then(|| word.to_owned()));
            } else {
                let chars: Vec<char> = part.chars().collect();
                pieces.extend(chars.windows(2).map(String::from_iter));
            }
        }
    }
    pieces.retain(|p| !COMMON.contains(&p.as_str()));
    pieces
}

/// `run` cut where it goes from ASCII to others or back: `AI记账` into `AI` and `记账`.
fn split_letters(run: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut from = 0;
    let mut was = None;
    for (i, c) in run.char_indices() {
        if was.is_some_and(|w| w != c.is_ascii()) {
            parts.push(&run[from..i]);
            from = i;
        }
        was = Some(c.is_ascii());
    }
    parts.push(&run[from..]);
    parts
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn plugin(zh: &str, en: &str, keywords: Value) -> Manifest {
        let mut agent = json!({ "actions": [{ "id": "add", "description": { "zh": "加一个" }, "params": { "type": "object" } }] });
        if !keywords.is_null() {
            agent["keywords"] = keywords;
        }
        serde_json::from_value(json!({
            "name": { "zh": zh, "en": en }, "description": { "zh": "说明" }, "author": { "name": "作者" }, "version": "1.0.0", "api": "1.9",
            "categories": ["tool"], "icon": "icon.svg", "screens": ["phone"], "background": "background.html", "agent": agent,
        }))
        .unwrap()
    }

    #[test]
    fn a_plugin_is_told_by_its_name_a_piece_of_it_or_a_keyword() {
        let habits = plugin("习惯打卡", "Habits", json!({ "zh": ["卡"], "en": ["check in"] }));
        for text in ["加一个习惯：每天喝水", "跑步打卡", "昨天也背了单词，补一下卡", "Add a habit: read", "CHECK IN for running"]
        {
            assert!(mentions(text, &habits), "{text}");
        }
        for text in ["明天下午去跑步", "inhabited island", "recheck in the morning"] {
            assert!(!mentions(text, &habits), "{text}");
        }
    }

    #[test]
    fn what_most_texts_have_tells_nothing_but_in_the_whole_name() {
        let comments = plugin("事项评论", "Task Comments", Value::Null);
        assert!(!mentions("新建一个事项：买菜", &comments) && !mentions("a task for tomorrow", &comments));
        assert!(mentions("给报告加条评论", &comments) && mentions("add a comment", &comments));
        let time = plugin("时间记录", "Time Tracker", Value::Null);
        assert!(!mentions("记录开会时间", &time) && mentions("用时间记录开始计时", &time) && mentions("start the time tracker", &time));
        let ledger = plugin("AI记账", "Ledger", Value::Null);
        assert!(mentions("记账：午饭 25", &ledger) && !mentions("AI 课作业", &ledger));
    }
}
