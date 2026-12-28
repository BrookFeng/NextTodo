//! Cases of what plugins are to do (docs/ai.md#用插件的功能): asked as the server asks, once as ever and, the text naming a plugin,
//! once more, whose answer is what is checked.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use nexttodo_core::model::{Plugin, PluginId, Suggestion, TaskId};
use nexttodo_server::ai::actions::{self, First, Mentioned};
use nexttodo_server::ai::llm::Config;
use nexttodo_server::ai::{organize, tidy};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::{ME, Outcome, RawCase, chat, notes, snapshot, tidy_data};

/// A file of cases that has plugins: what each declares, and what it holds `now` by its actions that read.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct File {
    plugins: Vec<Declared>,
    pub cases: Vec<RawCase>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Declared {
    id: PluginId,
    name: Value,
    description: Value,
    agent: Value,
    #[serde(default)]
    now: Map<String, Value>,
}

pub struct Plugins {
    installed: Vec<Plugin>,
    held: BTreeMap<PluginId, Map<String, Value>>,
}

impl File {
    pub fn plugins(&mut self) -> anyhow::Result<Plugins> {
        let mut installed = Vec::new();
        let mut held = BTreeMap::new();
        for p in self.plugins.drain(..) {
            let file = uuid::Uuid::now_v7();
            let manifest = json!({
                "name": p.name, "description": p.description, "author": { "name": "A" }, "version": "1.0.0", "api": "1.9", "categories": ["tool"],
                "icon": "icon.svg", "screens": ["phone"], "background": "background.html", "agent": p.agent,
            });
            let package = json!({ "manifest": manifest, "file": file, "size": 1, "installed_at": 0, "updated_at": 0, "generation": file });
            installed.push(serde_json::from_value(json!({ "id": p.id, "on": "all", "package": package }))?);
            held.insert(p.id, p.now);
        }
        Ok(Plugins { installed, held })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expect {
    /// The actions, each the plugin's name, the action's id, and what its arguments are to be (`fits`), in any order; no others.
    calls: Vec<(String, String, Map<String, Value>)>,
    /// Whether something is said that the plugins can't do.
    #[serde(default)]
    cannot: bool,
    /// Of an adding, how many tasks are left to add: at least, at most; each of `facts` in some of them, in one of its wordings; and what
    /// is left for tidying, each by a word in it, empty unless said.
    tasks: Option<(usize, usize)>,
    #[serde(default)]
    facts: Vec<Vec<String>>,
    #[serde(default)]
    edits: Vec<String>,
    /// Of a tidying, the tasks that go, with an action or not, exactly these; and those that may change otherwise, `"new"` for new ones.
    #[serde(default)]
    moved: BTreeSet<i64>,
    #[serde(default)]
    changed: Vec<Value>,
}

/// Whether `got` is as `want` has it: `~words` for a text with them, a list for one of it or for a list with each, `null` for none, an
/// object for one with those fields, anything else for just that.
fn fits(want: &Value, got: Option<&Value>) -> bool {
    match (want, got) {
        (Value::Null, got) => got.is_none_or(Value::is_null),
        (Value::Array(want), Some(Value::Array(got))) => want.iter().all(|w| got.iter().any(|g| fits(w, Some(g)))),
        (Value::Array(want), got) => want.iter().any(|w| fits(w, got)),
        (Value::String(w), Some(Value::String(g))) => {
            w.strip_prefix('~').map_or(w == g, |part| g.to_lowercase().contains(&part.to_lowercase()))
        }
        (Value::Object(want), Some(Value::Object(got))) => want.iter().all(|(k, w)| fits(w, got.get(k))),
        (Value::Number(w), Some(Value::Number(g))) => w.as_f64() == g.as_f64(),
        (want, got) => Some(want) == got,
    }
}

/// What the second question came to, as the server would have it.
struct Came {
    calls: Vec<(String, String, Map<String, Value>)>,
    cannot: Vec<String>,
    problems: Vec<String>,
}

pub fn ask(config: &Config, system: Option<&str>, e: &Expect, plugins: &Plugins, input: &Value, case: usize, run: usize) -> Outcome {
    let mut answer = String::new();
    let mut seconds = 0.0;
    let problems = match asked(config, system, e, plugins, input, &mut answer, &mut seconds) {
        Err(why) => vec![format!("出错：{why}")],
        Ok(came) => {
            let mut problems = came.problems;
            let mut left = came.calls;
            for (plugin, action, args) in &e.calls {
                match left.iter().position(|(p, a, got)| p == plugin && a == action && args.iter().all(|(k, w)| fits(w, got.get(k)))) {
                    Some(i) => drop(left.remove(i)),
                    None => problems.push(format!("缺动作 {plugin}.{action} {}", Value::Object(args.clone()))),
                }
            }
            problems.extend(left.iter().map(|(p, a, args)| format!("多动作 {p}.{a} {}", Value::Object(args.clone()))));
            if e.cannot && came.cannot.is_empty() {
                problems.push("没说做不到".into());
            }
            problems
        }
    };
    Outcome { case, run, answer, problems, facts: (0, 0), seconds }
}

fn asked(
    config: &Config,
    system: Option<&str>,
    e: &Expect,
    plugins: &Plugins,
    input: &Value,
    said: &mut String,
    seconds: &mut f64,
) -> Result<Came, String> {
    let text = input["text"].as_str().or(input["request"].as_str()).expect("a case's text");
    let mentioned = actions::mentioned(&plugins.installed, text);
    let held: Vec<Map<String, Value>> = mentioned.iter().map(|m| plugins.held.get(&m.id).cloned().unwrap_or_default()).collect();
    let hand = |first: First, said: &mut String, seconds: &mut f64| {
        let (mut prompt, known) =
            actions::prompt(text, input["local_time"].as_str().expect("a local time"), "小周", &first, &mentioned, &held);
        if let Some(system) = system {
            prompt.system = system.to_owned();
        }
        let (answer, took) = chat(config, &prompt);
        *seconds += took;
        let answer = answer?;
        *said += &format!("{answer}\n");
        actions::parse(&answer, &mentioned, known)
    };
    let name = |m: &[Mentioned], id: &PluginId| m.iter().find(|m| m.id == *id).map(|m| m.name.clone()).expect("one named");
    let mut problems = Vec::new();
    if input.get("request").is_none() {
        let snap = snapshot(input);
        let shown = organize::Shown {
            tasks: snap.tasks.iter().map(|t| (t.number, t.id)).collect(),
            attachments: Vec::new(),
            pictures: Vec::new(),
            kept: Default::default(),
        };
        let (first, took) = super::chat(config, &organize::chat(organize::SYSTEM, input));
        let first = first?;
        *said += &format!("{first}\n");
        let organized = organize::parse(&first, &shown)?;
        let tasks = actions::listed(&first, "tasks");
        let (mut kept, mut edits) = (tasks.clone(), organized.edits.clone());
        let (mut calls, mut cannot) = (Vec::new(), Vec::new());
        if !mentioned.is_empty() {
            let handed = hand(First::Added { tasks: tasks.clone(), left: organized.edits.clone() }, said, seconds)?;
            let (dropped, gone) = (handed.dropped("task-"), handed.dropped("left-"));
            kept = tasks.iter().enumerate().filter(|(i, _)| !dropped.contains(i)).map(|(_, t)| t.clone()).collect();
            edits = organized.edits.iter().enumerate().filter(|(i, _)| !gone.contains(i)).map(|(_, e)| e.clone()).collect();
            // The tasks' ids as the question has them.
            calls =
                handed.calls(false, |_| None).into_iter().map(|c| (name(&mentioned, &c.plugin), String::from(c.action), c.args)).collect();
            cannot = handed.cannot.clone();
        }
        *seconds += took;
        let titles: Vec<&str> = kept.iter().filter_map(|t| t["title"].as_str()).collect();
        if let Some((least, most)) = e.tasks
            && !(least..=most).contains(&kept.len())
        {
            problems.push(format!("事项 {} 条，应为 {least}–{most}：{}", kept.len(), titles.join("；")));
        }
        let all = kept.iter().map(Value::to_string).collect::<String>();
        problems.extend(e.facts.iter().filter(|f| !f.iter().any(|w| all.contains(w.as_str()))).map(|f| format!("事项里没有：{}", f[0])));
        if e.edits.is_empty() && !edits.is_empty() {
            problems.push(format!("不该留下要修改的：{}", edits.join("；")));
        }
        problems.extend(e.edits.iter().filter(|w| !edits.iter().any(|e| e.contains(w.as_str()))).map(|w| format!("没有留下要修改的：{w}")));
        return Ok(Came { calls, cannot, problems });
    }
    let (snap, job) = tidy_data(input);
    let (prompt, shown) = tidy::prompt(&job, snap, ME, notes(input));
    let given = prompt.user.clone();
    let (first, took) = super::chat(config, &prompt);
    let first = first?;
    *said += &format!("{first}\n");
    let (suggestions, moved, mut calls, cannot) = if mentioned.is_empty() {
        (tidy::parse(&first, &shown)?, Vec::new(), Vec::new(), Vec::new())
    } else {
        let suggested = actions::listed(&first, "suggestions");
        let handed = hand(First::Tidied { tasks: tidy::open_tasks(&given), suggestions: suggested.clone() }, said, seconds)?;
        let (left, plugins) = handed.over_tidying(&first, &suggested, &shown)?;
        let moved: Vec<TaskId> = plugins.calls.iter().flat_map(|c| c.moved.clone()).collect();
        let calls: Vec<_> = plugins.calls.into_iter().map(|c| (name(&mentioned, &c.plugin), String::from(c.action), c.args)).collect();
        (left, moved, calls, plugins.cannot)
    };
    *seconds += took;
    let numbers: HashMap<TaskId, i64> = shown.tasks().into_iter().map(|(n, id)| (id, n)).collect();
    // The ids of tasks there are back as the case has them.
    for (_, _, args) in &mut calls {
        for v in args.values_mut() {
            if let Some(n) = v.as_str().and_then(|s| numbers.iter().find(|(id, _)| id.0.to_string() == s)).map(|(_, n)| n) {
                *v = format!("task-{n}").into();
            }
        }
    }
    let mut gone: BTreeSet<i64> = moved.iter().filter_map(|id| numbers.get(id).copied()).collect();
    for s in &suggestions {
        match s {
            Suggestion::Delete(d) => drop(gone.insert(numbers[&d.delete])),
            Suggestion::Edit(t) if !e.changed.contains(&json!(numbers[&t.task])) => {
                problems.push(format!("改了 #{}：{}", numbers[&t.task], t.reason))
            }
            Suggestion::Create(t) if !e.changed.contains(&json!("new")) => problems.push(format!("新建了 {}", t.title.as_str())),
            _ => {}
        }
    }
    if gone != e.moved {
        problems.push(format!("删除 {gone:?}，应为 {:?}", e.moved));
    }
    Ok(Came { calls, cannot, problems })
}
