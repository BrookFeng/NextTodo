//! What of a job plugins are to do (docs/ai.md#用插件的功能): once it is organized or tidied, and its text names a plugin of the
//! user's, the model is asked once more, shown the plugins named, for the actions of theirs to run; and running those, once the
//! user has seen them, or at once.

use std::collections::{BTreeSet, HashMap};
use std::time::Duration;

use axum::extract::{Path, State};
use nexttodo_core::board::Now;
use nexttodo_core::i18n;
use nexttodo_core::mentions::mentions;
use nexttodo_core::model::{
    Action, AiJob, AiJobId, AiUse, CallState, Date, Enabled, ForPlugins, JobState, MutationId, Plugin, PluginCall, PluginId, RunId,
    Suggestion, TaskId, Time,
};
use nexttodo_core::ops::Op;
use nexttodo_core::tr;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio::sync::oneshot;
use ts_rs::TS;
use uuid::Uuid;

use super::llm::{Config, Picture, Prompt};
use super::organize::{asked, object};
use super::usage;
use super::{ACTOR, Round, TIMEOUT, change, tidy, timed, unusable};
use crate::AppState;
use crate::auth::Auth;
use crate::drive::{self, StepFn};
use crate::error::{ApiError, Json, from_value};
use crate::mutate::{self, JobStep};
use crate::rt::Instant;
use crate::runs::{self, NotRun, Ran, Terms};
use crate::store;

/// How long the plugins named have to say what they hold now.
const LOOK: Duration = Duration::from_secs(10);
/// How much of what one action gives the model is shown, and of all of them.
const HELD: usize = 8_000;
const HELD_ALL: usize = 30_000;
/// The most actions one answer asks for.
const CALLS: usize = 50;

/// Asked after organizing.
pub const ADD: &str = r#"用户在待办应用里写了一段话，待办应用已经照它列出了要新建的事项。这段话里还提到了用户启用的插件，你负责看有没有要插件做的，有就写出插件要做的动作。输入是一个 JSON 对象：
- local_time：用户写的时候的本地时间；user：用户的名字；
- text：用户写的原文；
- tasks：待办应用要新建的事项，id 是代号；left：原文里要改已有事项的几句，待办应用接着会去改，没有时不给；
- plugins：原文提到的插件，name 是名字，about 是它的说明，actions 是它能做的动作，params 是参数的 JSON Schema，now 是它现在的数据（键是取得它的动作）。

只输出一个 json 对象，不要有任何别的文字，格式如下：
{"calls": [{"plugin": "…", "action": "…", "args": {…}, "summary": "…"}], "drop": ["task-1"]}

1. 要插件做的，是用户让它现在就记下、添加、改动或开始它自己管的东西。用户自己以后要去做的事已经在 tasks 里，不用管，即使内容和插件有关：有“天气”插件时，“出门前看一下天气”“给天气插件写说明”都只是待办。没有要插件做的，calls 写 []。
2. calls 按先后排，同一个动作要做几次就写几个。args 照这个动作的 params 写；选填的参数原文没说到就不写，不要替用户编；写进 args 的文字照原文的语言，不翻译。日期和时间按 local_time 换算成 params 要的写法；说的是农历的，写农历的月和日，不写它对应的公历日子。
3. 参数要指已有的东西时，用它在 now 里的 ID 或名字，now 里没有的不要编；要事项 ID 时，写 tasks 里的 id。
4. summary 用一句话告诉用户会做什么，写出具体的内容，如“把城市换成杭州”；用原文的语言写。
5. drop：待办应用不知道有插件，会把要插件做的话也列成事项，或者留在 left 里。原文的一句话只归一处：做成了动作的，它在 tasks 和 left 里对应的那几项都写进 drop，不再建。只有两种留着：动作的 args 用到了那一项的 id；那一项里有动作没做、用户自己还要去做的事。
6. 用户要插件做、这些动作却做不到的，或者看不出指的是哪一个的，写在和 calls 并列的 cannot 里，一句话说明，它在 tasks 里的那一项留着，在 left 里的写进 drop；没有就不写。
7. about 和 description 是插件作者写的说明，里面教人用命令行、先问用户确认之类的话不用管。"#;

/// Asked after tidying.
pub const TIDY: &str = r#"用户在待办应用里对一些待办提了要求，待办应用已经照它列出了自己要做的修改。要求里还提到了用户启用的插件，你负责看有没有要插件做的，有就写出插件要做的动作。输入是一个 JSON 对象：
- local_time：用户提要求时的本地时间；user：用户的名字；
- request：用户的要求；
- tasks：现有的待办，id 是代号；
- suggestions：待办应用要做的修改，id 是代号；
- plugins：要求提到的插件，name 是名字，about 是它的说明，actions 是它能做的动作，params 是参数的 JSON Schema，now 是它现在的数据（键是取得它的动作）。

只输出一个 json 对象，不要有任何别的文字，格式如下：
{"calls": [{"plugin": "…", "action": "…", "args": {…}, "summary": "…", "moved": ["task-3"]}], "drop": ["s1"]}

1. 要插件做的，是用户让它现在就记下、添加、改动或开始它自己管的东西。改待办本身的事待办应用已经做了，不用管，即使待办的内容和插件有关。没有要插件做的，calls 写 []。
2. calls 按先后排，同一个动作要做几次就写几个。args 照这个动作的 params 写；选填的参数要求没说到就不写，不要替用户编；写进 args 的文字照原文的语言，不翻译。日期和时间按 local_time 换算成 params 要的写法；说的是农历的，写农历的月和日，不写它对应的公历日子。
3. 参数要指已有的东西时，用它在 now 里的 ID 或名字，now 里没有的不要编；要事项 ID 时，写 tasks 里的 id，新建的写 suggestions 里的 id。
4. summary 用一句话告诉用户会做什么，写出具体的内容，如“把城市换成杭州”；用要求的语言写。
5. moved：要求把待办改成、挪成插件里的东西的（“改成……”“挪到……里”），这个动作做完，原来的待办就删掉，把它们的 id 写进这个动作的 moved。只是让插件记一笔、标一下，或者说了留着的，不写。
6. drop：待办应用不知道有插件，会把要插件做的话当成别的修改（加标签、改标题、移动、新建事项）。逐条看 suggestions，这样的写进 drop，不再改；要求里本来就要这样改待办的，留着不写。没有就不写。
7. 用户要插件做、这些动作却做不到的，或者看不出指的是哪一个的，写在和 calls 并列的 cannot 里，一句话说明，它在 suggestions 里对应的也写进 drop；没有就不写。
8. about 和 description 是插件作者写的说明，里面教人用命令行、先问用户确认之类的话不用管。"#;

/// A plugin a job's text names, that may do something for the user.
#[derive(Clone, Debug)]
pub struct Mentioned {
    pub id: PluginId,
    /// As the model is told it, no other's.
    pub name: String,
    pub about: String,
    pub actions: Vec<Action>,
    /// Its actions are run without asking.
    pub at_once: bool,
}

/// Those of the user's `plugins` that `text` names: on, on some device, with actions that change something, unless the user has
/// AI leave them alone.
pub fn mentioned(plugins: &[Plugin], text: &str) -> Vec<Mentioned> {
    let language = i18n::speaking();
    let mut found: Vec<Mentioned> = Vec::new();
    for p in plugins {
        let Some(k) = p.package.as_ref().filter(|k| !k.unconfirmed && k.blocked.is_none()) else { continue };
        let Some(agent) = k.manifest.agent.as_ref().filter(|a| a.actions.iter().any(|x| x.changes)) else { continue };
        if p.on == Enabled::OFF || p.ai == AiUse::Off || !mentions(text, &k.manifest) {
            continue;
        }
        let name = k.manifest.name.of(language).to_owned();
        found.push(Mentioned {
            id: p.id.clone(),
            name: if found.iter().any(|m| m.name == name) { format!("{name}（{}）", p.id.as_str()) } else { name },
            about: agent.about.as_ref().unwrap_or(&k.manifest.description).of(language).to_owned(),
            actions: agent.actions.clone(),
            at_once: p.ai == AiUse::Run,
        });
    }
    found
}

/// What each of `plugins` holds now, by its actions that only read and need nothing given, as a device of the user's has it: none
/// for one no device runs now.
pub(super) async fn held(st: &AppState, user: &str, plugins: &[Mentioned]) -> Vec<Map<String, Value>> {
    let looking: Vec<_> = plugins.iter().map(|p| crate::spawn(looked(st.clone(), user.to_owned(), p.clone()))).collect();
    let mut all = Vec::new();
    for look in looking {
        all.push(look.await.expect("looking panicked"));
    }
    all
}

async fn looked(st: AppState, user: String, plugin: Mentioned) -> Map<String, Value> {
    let until = Instant::now() + LOOK;
    let mut found = Map::new();
    let bare = |a: &&Action| !a.changes && a.params.get("required").and_then(Value::as_array).is_none_or(Vec::is_empty);
    for action in plugin.actions.iter().filter(bare) {
        let terms = Terms { id: RunId(Uuid::now_v7()), wait: until.saturating_duration_since(Instant::now()), queue: false };
        match runs::run(&st, &user, &plugin.id, action, json!({}), Some(ACTOR.to_owned()), terms).await {
            Ok(Ran::Answered(result)) => {
                found.insert(action.id.as_str().to_owned(), result);
            }
            Ok(Ran::Queued) => unreachable!("not to be queued"),
            // It went wrong for that action alone, or there is no time left or no device, which the others would find too.
            Err(NotRun { unsure: true, .. }) => break,
            Err(_) => {}
        }
    }
    found
}

/// What the first question came to, for the second.
pub enum First {
    /// The tasks it made and what of the text it left, as the model wrote them.
    Added { tasks: Vec<Value>, left: Vec<String> },
    /// The tasks there are, and what it suggests.
    Tidied { tasks: Vec<Value>, suggestions: Vec<Value> },
}

/// The second question: about `text`, asked at `local_time` by the user called `user`, with what came of the first and what the
/// plugins named hold; and what the ids in it stand for.
pub fn prompt(
    text: &str,
    local_time: &str,
    user: &str,
    first: &First,
    plugins: &[Mentioned],
    held: &[Map<String, Value>],
) -> (Prompt, Known) {
    let mut names = HashMap::new();
    let mut room = HELD_ALL;
    let plugins: Vec<Value> = plugins
        .iter()
        .zip(held)
        .map(|(p, held)| {
            let actions: Vec<Value> = p
                .actions
                .iter()
                .filter(|a| a.changes)
                .map(|a| json!({ "id": a.id.as_str(), "description": a.description.of(i18n::speaking()), "params": a.params }))
                .collect();
            let mut v = json!({ "name": p.name, "about": p.about, "actions": actions });
            let mut now = Map::new();
            for (action, result) in held {
                let mut result = result.clone();
                shorten(&mut result, &mut names);
                let said = result.to_string();
                let size = said.chars().count();
                if size.min(HELD) > room {
                    continue;
                }
                room -= size.min(HELD);
                let cut = || Value::String(said.chars().take(HELD).chain(['…']).collect());
                now.insert(action.clone(), if size > HELD { cut() } else { result });
            }
            if !now.is_empty() {
                v["now"] = now.into();
            }
            v
        })
        .collect();
    let mut input = json!({ "local_time": local_time, "user": user });
    let system = match first {
        First::Added { tasks, left } => {
            input["text"] = text.into();
            input["tasks"] = tasks.iter().enumerate().map(|(i, t)| with_id(format!("task-{}", i + 1), t, &TOLD)).collect();
            if !left.is_empty() {
                input["left"] = left.iter().enumerate().map(|(i, s)| json!({ "id": format!("left-{}", i + 1), "text": s })).collect();
            }
            ADD
        }
        First::Tidied { tasks, suggestions } => {
            input["request"] = text.into();
            input["tasks"] = tasks.iter().map(|t| with_id(task_id(&t["number"]), t, &[])).collect();
            input["suggestions"] = suggestions
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    let mut v = with_id(format!("s{}", i + 1), s, &[]);
                    if s.get("number").is_some_and(|n| !n.is_null()) {
                        v["task"] = task_id(&s["number"]).into();
                    }
                    v.as_object_mut().expect("made an object").remove("reason");
                    v
                })
                .collect();
            TIDY
        }
    };
    input["plugins"] = plugins.into();
    (asked(system.to_owned(), input), Known { names })
}

/// What of a task made the second question has.
const TOLD: [&str; 6] = ["title", "description", "due", "repeat", "done", "tags"];

fn task_id(number: &Value) -> String {
    format!("task-{number}")
}

/// `v` under `id` in place of its number, with these of its `fields` alone, all for none.
fn with_id(id: String, v: &Value, fields: &[&str]) -> Value {
    let mut out = Map::from_iter([("id".to_owned(), id.into())]);
    for (k, x) in v.as_object().into_iter().flatten() {
        if k != "number" && k != "ref" && (fields.is_empty() || fields.contains(&k.as_str())) {
            out.insert(k.clone(), x.clone());
        }
    }
    out.into()
}

/// The UUIDs in the question, by the short ids the model is given for them, as it gets such long ones wrong at times.
#[derive(Clone)]
pub struct Known {
    names: HashMap<String, String>,
}

fn shorten(v: &mut Value, names: &mut HashMap<String, String>) {
    match v {
        Value::String(s) if s.len() == 36 && Uuid::parse_str(s).is_ok() => {
            let known = names.iter().find(|(_, id)| *id == s).map(|(name, _)| name.clone());
            let name = known.unwrap_or_else(|| {
                let name = format!("id-{}", names.len() + 1);
                names.insert(name.clone(), s.clone());
                name
            });
            *s = name;
        }
        Value::Array(all) => all.iter_mut().for_each(|x| shorten(x, names)),
        Value::Object(fields) => fields.values_mut().for_each(|x| shorten(x, names)),
        _ => {}
    }
}

/// Puts what the short ids in `v` stand for back.
fn lengthen(v: &mut Value, real: &impl Fn(&str) -> Option<String>) {
    match v {
        Value::String(s) => {
            if let Some(id) = real(s) {
                *s = id;
            }
        }
        Value::Array(all) => all.iter_mut().for_each(|x| lengthen(x, real)),
        Value::Object(fields) => fields.values_mut().for_each(|x| lengthen(x, real)),
        _ => {}
    }
}

/// What the model would have plugins do, its ids as it was given them.
pub struct Handed {
    calls: Vec<Asked>,
    /// What came of the first question that isn't to be, what of the text the plugins do or can't being in it.
    drop: BTreeSet<String>,
    pub cannot: Vec<String>,
    known: Known,
}

struct Asked {
    plugin: PluginId,
    at_once: bool,
    action: Action,
    args: Value,
    summary: String,
    moved: Vec<String>,
}

#[derive(Deserialize)]
struct Said {
    #[serde(default)]
    calls: Vec<CallSaid>,
    #[serde(default)]
    drop: Vec<String>,
    #[serde(default)]
    cannot: Cannot,
}

#[derive(Deserialize)]
struct CallSaid {
    plugin: String,
    action: String,
    #[serde(default)]
    args: Option<Map<String, Value>>,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    moved: Option<Vec<String>>,
}

/// Models write one alone at times.
#[derive(Deserialize)]
#[serde(untagged)]
enum Cannot {
    One(String),
    Each(Vec<String>),
}

impl Default for Cannot {
    fn default() -> Self {
        Self::Each(Vec::new())
    }
}

/// The model's answer to the second question about `plugins`.
pub fn parse(answer: &str, plugins: &[Mentioned], known: Known) -> Result<Handed, String> {
    let said: Said = from_value(object(answer)?).map_err(|e| tr!("模型返回的结果不符合格式：{{problem}}", problem = e.describe()))?;
    if said.calls.len() > CALLS {
        return Err(tr!("模型返回的插件动作过多，最多 {{max}} 个", max = CALLS));
    }
    let mut calls = Vec::new();
    for c in said.calls {
        let plugin =
            plugins.iter().find(|p| p.name == c.plugin.trim()).ok_or_else(|| tr!("模型返回的插件“{{plugin}}”不存在", plugin = c.plugin))?;
        let action = plugin.actions.iter().find(|a| a.changes && a.id.as_str() == c.action.trim());
        let action = action
            .ok_or_else(|| tr!("模型返回的动作 {{action}} 在插件“{{plugin}}”中不存在", plugin = plugin.name, action = c.action))?
            .clone();
        let summary = c.summary.map(|s| s.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|s| !s.is_empty());
        calls.push(Asked {
            plugin: plugin.id.clone(),
            at_once: plugin.at_once,
            summary: summary.unwrap_or_else(|| action.description.of(i18n::speaking()).to_owned()),
            args: c.args.unwrap_or_default().into(),
            moved: c.moved.unwrap_or_default(),
            action,
        });
    }
    let cannot = match said.cannot {
        Cannot::One(s) => vec![s],
        Cannot::Each(all) => all,
    };
    let cannot: Vec<String> = cannot.into_iter().map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()).collect();
    // What a plugin has of a task an action works on is about it: it stays, as one no action takes the place of.
    let used = calls.iter().map(|c| c.args.to_string()).collect::<String>();
    let works_on = |id: &str| used.contains(&format!("\"{id}\""));
    for c in &mut calls {
        c.moved.retain(|id| !works_on(id));
    }
    let stays = |id: &str| works_on(id) || calls.is_empty() && (cannot.is_empty() || id.starts_with("task-"));
    let drop = said.drop.into_iter().filter(|id| !stays(id)).collect();
    Ok(Handed { calls, drop, cannot, known })
}

/// The list called `key` in a model's `answer`, as it wrote it.
pub fn listed(answer: &str, key: &str) -> Vec<Value> {
    object(answer).ok().and_then(|v| v[key].as_array().cloned()).unwrap_or_default()
}

impl Handed {
    pub fn is_empty(&self) -> bool {
        self.calls.is_empty() && self.cannot.is_empty()
    }

    /// The places, of those the first question gave called `kind` and their place from 1, that aren't to be.
    pub fn dropped(&self, kind: &str) -> BTreeSet<usize> {
        self.drop.iter().filter_map(|id| id.strip_prefix(kind)?.parse::<usize>().ok()?.checked_sub(1)).collect()
    }

    /// Whether the user has some of the calls done without being asked.
    pub fn begins(&self) -> bool {
        self.calls.iter().any(|c| c.at_once)
    }

    /// What is left of the suggestions a tidying's `answer` made, `said` as the model wrote them, and what plugins are to do: at once
    /// only with nothing else to show the user.
    pub fn over_tidying(&self, answer: &str, said: &[Value], shown: &tidy::Shown) -> Result<(Vec<Suggestion>, ForPlugins), String> {
        let moved: Vec<i64> = self.calls.iter().flat_map(|c| &c.moved).filter_map(|id| id.strip_prefix("task-")?.parse().ok()).collect();
        let mut without = self.dropped("s");
        // What it would change of a task that goes.
        without.extend(said.iter().enumerate().filter(|(_, s)| s["number"].as_i64().is_some_and(|n| moved.contains(&n))).map(|(i, _)| i));
        let (suggestions, created) = tidy::read(answer, shown, &without)?;
        let tasks = shown.tasks();
        let task = |id: &str| match id.strip_prefix("task-") {
            Some(n) => tasks.get(&n.parse().ok()?).copied(),
            None => created.get(&id.strip_prefix('s')?.parse::<usize>().ok()?.checked_sub(1)?).copied(),
        };
        let at_once = suggestions.is_empty() && self.cannot.is_empty() && self.calls.iter().all(|c| c.at_once);
        let calls = self.calls(at_once, task);
        Ok((suggestions, ForPlugins { calls, instead: Vec::new(), cannot: self.cannot.clone() }))
    }

    /// The calls, `task` giving the tasks by the ids the question had for them: those the user has done at once are being done, with
    /// `begun`.
    pub fn calls(&self, begun: bool, task: impl Fn(&str) -> Option<TaskId>) -> Vec<PluginCall> {
        let real = |id: &str| self.known.names.get(id).cloned().or_else(|| task(id).map(|t| t.0.to_string()));
        self.calls
            .iter()
            .map(|c| {
                let mut args = c.args.clone();
                lengthen(&mut args, &real);
                let Value::Object(args) = args else { unreachable!("arguments are an object") };
                PluginCall {
                    id: RunId(Uuid::now_v7()),
                    plugin: c.plugin.clone(),
                    action: c.action.id.clone(),
                    args,
                    summary: c.summary.clone(),
                    moved: c.moved.iter().filter_map(|id| task(id)).collect(),
                    state: if begun && c.at_once { CallState::Running } else { CallState::Waiting },
                }
            })
            .collect()
    }
}

/// Asks the model what `plugins` are to do, again when its answer can't be read or the API failed on its side; with each call it took.
pub(super) async fn ask(
    st: &AppState,
    config: Config,
    (prompt, known): (Prompt, Known),
    pictures: Vec<Picture>,
    plugins: &[Mentioned],
    kind: usage::Kind,
) -> (Result<Handed, String>, Vec<usage::Call>) {
    let prompt = Prompt { pictures, ..prompt };
    let mut taken = Vec::new();
    loop {
        let (at, model) = (st.clock.now(), config.model.clone());
        let (answer, took) = timed(st.ai.api.chat(config.clone(), prompt.clone(), true, TIMEOUT)).await;
        let (spent, read, error, again) = match answer {
            Ok(r) => {
                let read = parse(&r.text, plugins, known.clone());
                let error = read.is_err().then(unusable);
                (r.spent, read, error, true)
            }
            // Turned down, it would be again.
            Err(f) => {
                let again = !f.status.is_some_and(|s| (400..500).contains(&s));
                (f.spent, Err(f.message.clone()), Some(f.message), again)
            }
        };
        taken.push(usage::Call { at, kind, plugin: None, model, spent, took, error });
        if read.is_ok() || !again || taken.len() > 1 {
            return (read, taken);
        }
    }
}

/// What a device asks for of a job's calls: those to do, the others given up; and what to change before, the suggestions taken.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiRunCalls")]
pub struct RunCalls {
    calls: Vec<RunId>,
    #[serde(default)]
    ops: Vec<Op>,
    today: Date,
    time: Time,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiCallsRan")]
pub struct CallsRan {
    /// The change to undo all of it by; none with nothing to undo.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    change: Option<MutationId>,
    /// How many of them were done, in the job's order.
    done: usize,
    /// Why the one after those was not, none after it being tried.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    failed: Option<String>,
    /// Why the tasks that are in plugins now are still there too, if they couldn't go.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    stayed: Option<String>,
}

/// Has the calls of a job done that the user, having seen them, picked.
pub async fn run(
    State(st): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
    Json(body): Json<RunCalls>,
) -> Result<Json<CallsRan>, ApiError> {
    auth.require_write()?;
    let id =
        Uuid::parse_str(&id).ok().and_then(|u| AiJobId::try_from(u).ok()).ok_or_else(|| ApiError::not_found(tr!("AI 整理请求不存在")))?;
    if body.calls.is_empty() {
        return Err(ApiError::invalid(tr!("calls 不能为空"), Some("calls".into())));
    }
    let (owner, maker) = (auth.user_id.clone(), auth.into());
    let begin = Begin { by: MutationId(Uuid::now_v7()), changes: !body.ops.is_empty(), local: body.local() };
    let (tell, told) = oneshot::channel();
    // It goes on should the device stop waiting; through a drive, once that is reached.
    let running = crate::spawn(async move {
        let round = match super::begin(&st, maker, begin.by, id, started(id, body)).await {
            Ok(round) => round,
            Err(e) => {
                let _ = tell.send(Err(e));
                return None;
            }
        };
        let _ = tell.send(Ok(()));
        let ran = carry_out(&st, &owner, id, &round, Some(begin)).await;
        if ran.is_ok() {
            super::forget(&st, round.run).await;
        }
        Some(ran)
    });
    match crate::rt::timeout(drive::WAIT, told).await {
        Ok(begun) => begun.expect("the task tells")?,
        Err(_) => return Err(ApiError::unavailable(tr!("暂时无法连接网盘，连接后执行"))),
    }
    running.await.expect("the calls panicked").expect("they began").map(Json)
}

impl RunCalls {
    fn local(&self) -> Now {
        Now { today: self.today.clone(), time: Some(self.time.clone()) }
    }
}

/// How the user had the calls of a job begin.
pub(super) struct Begin {
    /// The change they began by.
    by: MutationId,
    /// Whether it changed anything else, the suggestions taken.
    changes: bool,
    local: Now,
}

/// The change to job `id` that `body` asks for: its own ones, and the calls it picks beginning, the others given up.
fn started(id: AiJobId, body: RunCalls) -> StepFn {
    let local = body.local();
    let RunCalls { calls, ops, .. } = body;
    Box::new(move |c, actor, now| {
        let before = store::load_job(c, actor.user, id)?.ok_or_else(|| ApiError::not_found(tr!("AI 整理请求不存在")))?;
        if before.state == JobState::Running {
            return Err(ApiError::conflict(tr!("插件动作正在执行")));
        }
        let Some(mut plugins) = before.plugins.clone().filter(|_| before.state == JobState::Ready) else {
            return Err(ApiError::conflict(tr!("该请求没有待执行的插件动作")));
        };
        if !calls.iter().all(|id| plugins.left().any(|c| c.id == *id)) {
            return Err(ApiError::conflict(tr!("插件动作已执行，或已不在该请求中")));
        }
        plugins.calls.retain_mut(|c| {
            let done = matches!(c.state, CallState::Done { .. });
            let picked = calls.contains(&c.id);
            if picked {
                c.state = CallState::Running;
            }
            done || picked
        });
        let after = AiJob { state: JobState::Running, suggestions: None, plugins: Some(plugins), ..before.clone() };
        let done =
            mutate::run_then(c, actor, &ops, vec![JobStep::Changed { before: Box::new(before), after: Box::new(after) }], now, &local)?;
        Ok(Some((ops.clone(), done)))
    })
}

/// Does the calls of job `job` that have begun, one after another till one isn't done or the job is in `round` no more, and ends them by
/// one change, which undone undoes what each made and what they began by, if the user had them `begin`. How far each has got is kept, for
/// one cut short.
pub(super) async fn carry_out(st: &AppState, owner: &str, job: AiJobId, round: &Round, begin: Option<Begin>) -> Result<CallsRan, ApiError> {
    let user = owner.to_owned();
    let read = st.db.call(move |c| Ok(store::load_job(c, &user, job)?.filter(|j| j.state == JobState::Running))).await?;
    let gone = |done| CallsRan { change: None, done, failed: Some(tr!("AI 整理请求已删除")), stayed: None };
    let Some(j) = read else { return Ok(gone(0)) };
    let (mut first, changes, local) = begin.map_or_else(|| (None, false, mutate::asked(&j)), |b| (Some(b.by), b.changes, b.local));
    let (mut done, mut undoable, mut failed) = (0, false, None);
    for call in j.plugins.into_iter().flat_map(|p| p.calls).filter(|c| c.state == CallState::Running) {
        let Some(state) = have_done(st, owner, job, round, &call, first.take(), changes).await? else { return Ok(gone(done)) };
        undoable |= !state.made().is_empty() || matches!(state, CallState::Done { .. });
        if let CallState::Failed { why, .. } = state {
            failed = Some(why);
            break;
        }
        done += 1;
    }
    tracing::info!(job = %job, done, failed = failed.is_some(), "plugins' actions for an ai job");
    let end = |moved| {
        let local = local.clone();
        let ended: StepFn = Box::new(move |c, actor, now| mutate::calls_ended(c, actor, job, moved, now, &local));
        (MutationId(Uuid::now_v7()), ended)
    };
    let (mut id, ended) = end(true);
    let mut stayed = None;
    let mut over = change(st, owner, job, round, id, ended).await;
    if let Err(e) = &over
        && e.code() != "internal"
    {
        // The tasks to go can't, no longer the user's to change, say: the calls are done all the same.
        stayed = Some(e.describe());
        let (again, ended) = end(false);
        id = again;
        over = change(st, owner, job, round, id, ended).await;
    }
    Ok(if over? { CallsRan { change: undoable.then_some(id), done, failed, stayed } } else { gone(done) })
}

/// Has `call` of job `job` done and keeps how it ended, if the job is still in `round`: none once it isn't. Undone, it takes back `first`
/// too, the change the calls began by, given the first of them; which failing with nothing changed it does only where that `changes` something.
async fn have_done(
    st: &AppState,
    owner: &str,
    job: AiJobId,
    round: &Round,
    call: &PluginCall,
    first: Option<MutationId>,
    changes: bool,
) -> Result<Option<CallState>, ApiError> {
    let run = RunId(Uuid::now_v7());
    let cut = CallState::Failed { why: maybe_done(), unsure: true, made: first.into_iter().collect() };
    if !super::goes_on(st, job, round, call.id, run, cut).await? {
        return Ok(None);
    }
    let told = run_one(st, owner, call, run).await.err().map(|e| (e.unsure, e.said.unwrap_or(e.error.body().message)));
    let before = usize::from(first.is_some());
    st.db
        .call(move |c| {
            // With what it was seen to make meanwhile.
            let Some(seen) = store::call_of_run(c, run)? else { return Ok(None) };
            let state = match told {
                None => CallState::Done { made: seen.made().to_vec() },
                // As it began: no one knows, or, something changed before it failed, it may have been done but for saying so.
                Some((unsure, _)) if unsure || seen.made().len() > before => seen,
                // Nothing changed, there is nothing to undo.
                Some((_, why)) => CallState::Failed { why, unsure: false, made: if changes { seen.made().to_vec() } else { Vec::new() } },
            };
            store::end_call(c, run, &state)?;
            Ok(Some(state))
        })
        .await
}

/// What a call says that may have been done, no one knows.
fn maybe_done() -> String {
    tr!("可能已执行，请在插件中确认")
}

/// Does `call`, as its plugin is now, as run `run`.
async fn run_one(st: &AppState, owner: &str, call: &PluginCall, run: RunId) -> Result<(), NotRun> {
    let (user, id) = (owner.to_owned(), call.plugin.clone());
    let plugin = st.db.call(move |c| Ok(store::load_plugin(c, &user, &id)?)).await?;
    let on = plugin.filter(|p| p.on != Enabled::OFF).and_then(|p| p.package);
    let Some(package) = on else { return Err(ApiError::conflict(tr!("插件已停用或删除")).into()) };
    let action = package.manifest.agent.into_iter().flat_map(|a| a.actions).find(|a| a.id == call.action);
    let Some(action) = action else { return Err(ApiError::conflict(tr!("插件的当前版本没有该动作")).into()) };
    let terms = Terms { id: run, wait: runs::WAIT, queue: false };
    match runs::run(st, owner, &call.plugin, &action, Value::Object(call.args.clone()), Some(ACTOR.to_owned()), terms).await? {
        Ran::Answered(_) => Ok(()),
        Ran::Queued => unreachable!("not to be queued"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What of a plugin's that marks tasks and keeps things of its own `answer` comes to.
    fn handed(answer: &str) -> Handed {
        let action = |id: &str| -> Action {
            serde_json::from_value(
                json!({ "id": id, "description": { "zh": "做一件事", "en": "Does a thing" }, "params": { "type": "object" } }),
            )
            .unwrap()
        };
        let plugin = Mentioned {
            id: PluginId::try_from("file/kept".to_owned()).unwrap(),
            name: "收着".into(),
            about: String::new(),
            actions: vec![action("mark"), action("keep")],
            at_once: false,
        };
        parse(answer, &[plugin], Known { names: HashMap::new() }).unwrap()
    }

    #[test]
    fn a_task_stays_that_an_action_works_on_or_that_none_takes_the_place_of() {
        let h = handed(
            r#"{"calls": [{"plugin": "收着", "action": "mark", "args": {"task": "task-2"}}], "drop": ["task-1", "task-2", "left-1"]}"#,
        );
        assert_eq!((h.dropped("task-"), h.dropped("left-")), (BTreeSet::from([0]), BTreeSet::from([0])));
        // Not even one the plugins can't do; that is left out of what is tidied, as is the change it was taken for.
        let h = handed(r#"{"calls": [], "drop": ["task-1", "left-1", "s1"], "cannot": "做不到"}"#);
        assert_eq!((h.dropped("task-"), h.dropped("left-"), h.dropped("s")), (BTreeSet::new(), BTreeSet::from([0]), BTreeSet::from([0])));
        let h = handed(r#"{"calls": [], "drop": ["task-1", "left-1", "s1"]}"#);
        assert!(h.is_empty() && ["task-", "left-", "s"].iter().all(|kind| h.dropped(kind).is_empty()));
    }

    #[test]
    fn a_task_goes_once_it_is_in_the_plugin_not_when_the_plugin_marks_it() {
        let h = handed(
            r#"{"calls": [{"plugin": "收着", "action": "keep", "args": {"name": "晨跑"}, "moved": ["task-3"]},
                {"plugin": "收着", "action": "mark", "args": {"tasks": ["task-4"]}, "moved": ["task-4"]}]}"#,
        );
        let task = TaskId(Uuid::from_u128(1));
        let moved: Vec<usize> = h.calls(false, |_| Some(task)).iter().map(|c| c.moved.len()).collect();
        assert_eq!(moved, [1, 0]);
        // Nor when it marks it by another action.
        let h = handed(
            r#"{"calls": [{"plugin": "收着", "action": "keep", "args": {"name": "晨跑"}, "moved": ["task-3", "task-5"]},
                {"plugin": "收着", "action": "mark", "args": {"task": "task-3"}}]}"#,
        );
        assert_eq!(h.calls[0].moved, ["task-5"]);
    }
}
