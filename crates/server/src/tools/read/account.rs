//! What goes with the account: requests to AI and their use, devices and settings.

use nexttodo_core::board::Board;
use nexttodo_core::model::{AiJob, JobKind, JobState, UNLOCK_WITHIN_MS};
use nexttodo_core::tr;
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::ai::notes::notes_along;
use crate::ai::usage::{self, UsageArgs};
use crate::error::ApiError;
use crate::store;
use crate::tools::args::{AiNotesArgs, NoArgs};
use crate::tools::text::{self, ago, job_item};
use crate::tools::{Cx, Output, find_folder};

/// The AI jobs not done yet, oldest first: done ones are tasks by now, but for tidyings with
/// suggestions to take.
pub fn jobs(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let snap = store::shown(c, cx.user)?;
    // Not the recaps' reports, which are the app's (docs/ai.md#回顾总结).
    let jobs: Vec<&AiJob> = snap.ai_jobs.iter().filter(|j| j.kind != JobKind::Recap).collect();
    if jobs.is_empty() {
        return Ok(Output { text: tr!("暂无 AI 整理请求。"), data: json!([]) });
    }
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let (mut lines, mut data) = (Vec::new(), Vec::new());
    for j in jobs {
        let state = match j.state {
            JobState::Waiting => tr!("等待整理"),
            JobState::Running if j.plugins.is_some() => tr!("正在执行插件动作"),
            JobState::Running => tr!("正在整理"),
            JobState::Failed => tr!("整理失败：{{error}}", error = j.error.as_deref().unwrap_or_default()),
            JobState::Ready => {
                let suggested = j.suggestions.as_ref().map_or(0, Vec::len);
                let calls: Vec<&str> = j.plugins.iter().flat_map(|p| p.left()).map(|c| c.summary.as_str()).collect();
                let cannot = j.plugins.iter().flat_map(|p| &p.cannot).map(|what| tr!("插件无法处理：{{what}}", what = what));
                (suggested > 0 || j.plugins.is_none())
                    .then(|| tr!("{{count}} 条建议待用户确认", count = suggested))
                    .into_iter()
                    .chain(
                        (!calls.is_empty())
                            .then(|| tr!("{{count}} 个插件动作待用户确认：{{calls}}", count = calls.len(), calls = calls.join(&tr!("、")))),
                    )
                    .chain(cannot)
                    .collect::<Vec<_>>()
                    .join(&tr!("；"))
            }
        };
        let folder = b.path(j.folder_id);
        lines.push(format!("{} · {folder} · {state} · {}", job_item(j), ago(cx.now, j.updated_at)));
        let mut job =
            json!({ "id": j.id, "kind": j.kind, "start": job_item(j), "folder": folder, "state": j.state, "updated_at": j.updated_at });
        if let Some(error) = &j.error {
            job["error"] = error.as_str().into();
        }
        let calls: Vec<Value> = j
            .plugins
            .iter()
            .flat_map(|p| p.left())
            .map(|c| json!({ "plugin": c.plugin, "action": c.action, "args": c.args, "summary": c.summary }))
            .collect();
        if !calls.is_empty() {
            job["plugin_calls"] = calls.into();
        }
        data.push(job);
    }
    Ok(Output { text: lines.join("\n"), data: data.into() })
}

/// The user's notes for AI organizing, of the folders they see (docs/ai.md#说明): all of them, or those that go for one.
pub fn ai_notes(c: &Connection, cx: &Cx, a: AiNotesArgs) -> Result<Output, ApiError> {
    let snap = store::shown(c, cx.user)?;
    let b = Board::new(&snap, cx.local.clone(), cx.user);
    let notes = store::ai_notes(c, cx.user)?;
    let listed = match &a.folder {
        Some(path) => notes_along(&b, &notes, find_folder(&b, path)?),
        None => {
            let mut all: Vec<_> = notes.iter().filter(|(f, _)| f.is_none_or(|f| b.folder(f).is_some())).collect();
            all.sort_by_key(|(f, _)| b.path(**f));
            all.into_iter().map(|(f, text)| json!({ "folder": b.path(*f), "text": text })).collect()
        }
    };
    if listed.is_empty() {
        let text = if a.folder.is_some() { tr!("没有适用于该文件夹的 AI 说明。") } else { tr!("暂无 AI 说明。") };
        return Ok(Output { text, data: json!([]) });
    }
    let said = |n: &Value| {
        let (folder, text) = (n["folder"].as_str().expect("a path"), n["text"].as_str().expect("a note"));
        let folder = if folder == "/" { tr!("/（适用于所有文件夹）") } else { folder.to_owned() };
        format!("{folder}\n{}", text.lines().map(|l| format!("  {l}")).collect::<Vec<_>>().join("\n"))
    };
    Ok(Output { text: listed.iter().map(said).collect::<Vec<_>>().join("\n"), data: listed.into() })
}

/// The user's devices, to turn plugins on for (docs/design/plugins.md#启用和设备), and the web and desktop
/// apps among them to lock and unlock (docs/design.md#远程锁定和解锁).
pub fn devices(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let devices = store::devices(c, cx.user)?;
    if devices.is_empty() {
        return Ok(Output { text: tr!("暂无设备。"), data: json!([]) });
    }
    let lines = devices.iter().map(|d| {
        let state = match &d.request {
            _ if !d.app.locks() => None,
            Some(r) if r.lock => Some(tr!("正在锁定，等待该设备联网")),
            Some(r) if cx.now - r.at < UNLOCK_WITHIN_MS => Some(tr!("正在解锁")),
            _ if d.locked => Some(tr!("已锁定")),
            _ if !d.pin => Some(tr!("未设隐私锁")),
            _ => Some(tr!("未锁定")),
        };
        let parts = [Some(text::device(d)), Some(d.kind.name()), Some(d.app.name()), state, Some(d.id.to_string())];
        parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
    });
    Ok(Output { text: lines.collect::<Vec<_>>().join("\n"), data: serde_json::to_value(&devices)? })
}

/// What the user's calls to their models took (docs/ai.md#用量): all added up, then a page of them.
pub fn ai_usage(c: &Connection, cx: &Cx, a: UsageArgs) -> Result<Output, ApiError> {
    let u = usage::usage(c, cx.user, cx.now, &a)?;
    let asked: Vec<String> =
        a.kind.map(usage::Kind::name).into_iter().chain(a.plugin.as_ref().map(|p| p.as_str().to_owned())).chain(a.model.clone()).collect();
    let days = a.days();
    let t = &u.total;
    let sum = |calls: String| {
        if asked.is_empty() {
            tr!("近 {{count}} 天{{calls}}", count = days, calls = calls)
        } else {
            tr!("近 {{count}} 天（{{of}}）{{calls}}", count = days, of = asked.join(" · "), calls = calls)
        }
    };
    let mut lines = vec![if t.calls == 0 {
        sum(tr!("暂无调用。"))
    } else {
        let (input, output) = (text::count(t.input_tokens), text::count(t.output_tokens));
        sum(if t.failed > 0 {
            tr!(
                "调用 {{count}} 次（失败 {{failed}}），输入 {{input}}，输出 {{output}} token。",
                count = t.calls,
                failed = t.failed,
                input = input,
                output = output
            )
        } else {
            tr!("调用 {{count}} 次，输入 {{input}}，输出 {{output}} token。", count = t.calls, input = input, output = output)
        })
    }];
    for call in &u.calls {
        let n = |n: Option<i64>, of: Option<i64>, which: fn(i64) -> String| match (n, of) {
            (None, _) => "—".to_owned(),
            (Some(n), Some(of)) if of > 0 => tr!("{{v1}}（{{v2}}）", v1 = n, v2 = which(of)),
            (Some(n), _) => n.to_string(),
        };
        let secs = |ms: i64| tr!("{{seconds}} 秒", seconds = format!("{:.1}", ms as f64 / 1000.0));
        let kind = call.plugin.as_ref().map_or_else(|| call.kind.name(), |p| tr!("插件 {{id}}", id = p.as_str()));
        let mut line = format!("{} · {} · {} · {}", ago(cx.now, call.at), kind, call.model, secs(call.total_ms));
        if let Some(error) = &call.error {
            line += &format!(" · {}", tr!("失败：{{error}}", error = error));
        }
        let input = n(call.input_tokens, call.cached_tokens, |n| tr!("缓存 {{count}}", count = n));
        let output = n(call.output_tokens, call.reasoning_tokens, |n| tr!("思考 {{count}}", count = n));
        line += &format!(" · {} · {}", tr!("输入 {{input}}", input = input), tr!("输出 {{output}}", output = output));
        if let Some(first) = call.first_ms {
            line += &format!(" · {}", tr!("首字 {{time}}", time = secs(first)));
        }
        if let Some(tps) = call.tps {
            line += &format!(" · {tps} TPS");
        }
        lines.push(line);
    }
    if let (true, Some(last)) = (u.more, u.calls.last()) {
        lines.push(tr!("另有更早的：before 用 {{id}}。", id = last.id));
    }
    Ok(Output { text: lines.join("\n"), data: serde_json::to_value(&u).expect("usage serializes") })
}

pub fn prefs(c: &Connection, cx: &Cx, _: NoArgs) -> Result<Output, ApiError> {
    let snap = store::shown(c, cx.user)?;
    let (lines, data) = text::prefs(&snap.prefs, &Board::new(&snap, cx.local.clone(), cx.user));
    Ok(Output { text: lines.join("\n"), data })
}
