//! Turning the built-in plugins on by device (docs/design/plugins.md#启用和设备).

use axum::http::StatusCode;
use serde_json::json;

use super::text;
use crate::common::{TestApp, id};

#[tokio::test]
async fn an_agent_turns_plugins_on_by_the_devices_names_or_kinds() {
    let t = TestApp::new();
    let s = t.admin().await;
    let (phone, mac) = (id(), id());
    for (id, name, app, kind) in [(&phone, "iPhone", "ios", "phone"), (&mac, "MacBook", "desktop", "computer")] {
        t.mutate(&s, json!([{ "op": "device.set", "id": id, "name": name, "app": app, "kind": kind, "locked": false }])).await;
    }
    t.ok(&s, "enable", json!({ "plugin": "daily_summary", "on": ["MacBook", "iPhone"] })).await;
    t.ok(&s, "enable", json!({ "plugin": "AI 整理", "on": "phones" })).await;
    // Not undone, as settings are not: said as it is now.
    let turned = t.ok(&s, "enable", json!({ "plugin": "lunar", "on": "MacBook" })).await;
    assert_eq!(text(&turned), "农历（lunar）：MacBook");
    t.ok(&s, "enable", json!({ "plugin": "push", "on": "none" })).await;
    let listed = t.ok(&s, "plugins", json!({})).await;
    let mut both = [phone.clone(), mac.clone()];
    both.sort();
    assert_eq!(listed["data"][6], json!({ "id": "daily_summary", "name": "每日汇总", "on": both }));
    assert_eq!(
        text(&listed),
        [
            "接下来（next）：所有设备",
            "日历（calendar）：所有设备",
            "农历（lunar）：MacBook",
            "节假日（holidays）：所有设备",
            "倒数日（countdown）：未启用",
            "AI 整理（ai）：所有手机",
            &format!("每日汇总（daily_summary）：{}", if both[0] == phone { "iPhone、MacBook" } else { "MacBook、iPhone" }),
            "附件页（attachments）：所有设备",
            "回顾（recap）：所有设备",
            "日历订阅（ical）：已启用",
            "邮件和推送（push）：未启用",
            "隐私锁、写入系统日历：仅可在对应设备上启用或停用",
        ]
        .join("\n")
    );
    assert_eq!(t.tool(&s, "enable", json!({ "plugin": "番茄钟", "on": "all" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.tool(&s, "enable", json!({ "plugin": "lunar", "on": "iPad" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.tool(&s, "enable", json!({ "plugin": "lunar", "on": [] })).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn widgets_get_the_badges_after_titles_and_the_marks_of_the_plugins_they_name_first_named_first() {
    use crate::plugins::{check, forest, install, package};
    let t = TestApp::new();
    let s = t.admin().await;
    let mut generation = vec![];
    for zip in [package("1.0.0"), forest()] {
        let (_, checked) = check(&t, &s, &zip).await;
        assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
        generation.push(checked["file"].clone());
    }
    let (pomodoro, forest) = ("file/pomodoro", "file/forest");
    let task = id();
    t.mutate(&s, json!([{ "op": "task.create", "id": task, "title": "写", "due": { "date": "2030-01-02" } }])).await;
    let badge = |plugin: &str, g: usize, badge: serde_json::Value| json!({ "op": "plugin.badge", "plugin": plugin, "generation": generation[g], "task": task, "badge": badge });
    let mark = |plugin: &str, g: usize, day: &str, text: &str| json!({ "op": "plugin.mark", "plugin": plugin, "generation": generation[g], "day": day, "mark": { "text": text, "color": "warn" } });
    let r = t
        .mutate(
            &s,
            json!([
                badge(pomodoro, 0, json!({ "text": "🍅", "color": "primary", "place": "title" })),
                badge(forest, 1, json!({ "text": "林", "color": "neutral" })),
                mark(pomodoro, 0, "2030-01-02", "P"),
                mark(forest, 1, "2030-01-02", "F"),
                mark(forest, 1, "2030-01-03", "F2"),
                mark(forest, 1, "2030-02-01", "out"),
            ]),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let next =
        async |plugins: serde_json::Value| t.ok(&s, "next", json!({ "plugins": plugins })).await["data"]["tasks"][0]["badges"].clone();
    // Those with the tags don't go after the title.
    assert_eq!(next(json!([forest, pomodoro])).await, json!([{ "plugin": pomodoro, "text": "🍅", "color": "primary" }]));
    t.mutate(&s, json!([badge(forest, 1, json!({ "text": "林", "color": "neutral", "place": "title" }))])).await;
    let both = json!([{ "plugin": forest, "text": "林", "color": "neutral" }, { "plugin": pomodoro, "text": "🍅", "color": "primary" }]);
    assert_eq!(next(json!([forest, pomodoro])).await, both);
    assert_eq!(next(json!(["file/other"])).await, json!(null));
    assert_eq!(next(json!([])).await, json!(null));

    let agenda = async |plugins: serde_json::Value| {
        t.ok(&s, "agenda", json!({ "from": "2030-01-01", "days": 7, "plugins": plugins })).await["data"].clone()
    };
    let a = agenda(json!([pomodoro, forest])).await;
    assert_eq!(a["days"][0]["tasks"][0]["badges"], json!([both[1], both[0]]));
    assert_eq!(
        a["plugin_marks"],
        json!([
            { "date": "2030-01-02", "plugin": pomodoro, "text": "P", "color": "warn" },
            { "date": "2030-01-03", "plugin": forest, "text": "F2", "color": "warn" },
        ])
    );
    assert_eq!(agenda(json!([forest])).await["plugin_marks"][0]["text"], "F");
    assert_eq!(agenda(json!([])).await.get("plugin_marks"), None);
}

#[tokio::test]
async fn a_badge_says_of_each_time_what_it_is_to() {
    use crate::plugins::{check, install, package};
    let t = TestApp::new();
    let s = t.admin().await;
    let (_, checked) = check(&t, &s, &package("1.0.0")).await;
    assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
    let (plugin, task) = ("file/pomodoro", id());
    let birthday = json!({ "date": "2030-01-02", "repeat": { "every": 12, "unit": "month", "from": "due" } });
    let badge = json!({ "text": "岁数", "color": "primary", "place": "title", "times": { "2030-01-02": "79 岁", "2031-01-02": "80 岁" } });
    let r = t
        .mutate(
            &s,
            json!([
                { "op": "task.create", "id": task, "title": "外婆生日", "due": birthday },
                { "op": "plugin.badge", "plugin": plugin, "generation": checked["file"], "task": task, "badge": badge },
            ]),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let on = async |from: &str| {
        let a = t.ok(&s, "agenda", json!({ "from": from, "days": 1, "plugins": [plugin] })).await;
        a["data"]["days"][0]["tasks"][0]["badges"][0]["text"].clone()
    };
    assert_eq!([on("2030-01-02").await, on("2031-01-02").await, on("2032-01-02").await], ["79 岁", "80 岁", "岁数"]);
    let next = t.ok(&s, "next", json!({ "plugins": [plugin] })).await;
    assert_eq!(next["data"]["tasks"][0]["badges"][0]["text"], "79 岁");
}

#[tokio::test]
async fn a_cards_tasks_are_listed_as_its_plugin_has_them_those_waiting_or_only_to_view_too() {
    use crate::plugins::{check, install, package};
    let t = TestApp::new();
    let s = t.admin().await;
    let (_, checked) = check(&t, &s, &package("1.0.0")).await;
    assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
    let (plugin, [first, after, done, gone, folder, viewed]) = ("file/pomodoro", [id(), id(), id(), id(), id(), id()]);
    let r = crate::plugins::by_plugin(
        &t,
        &s,
        json!([
            { "op": "folder.create", "id": folder, "name": "课程", "access": "view" },
            { "op": "task.create", "id": viewed, "title": "上课", "folder_id": folder },
        ]),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = t
        .mutate(
            &s,
            json!([
                { "op": "task.create", "id": first, "title": "先做" },
                { "op": "task.create", "id": after, "title": "再做" },
                { "op": "task.create", "id": done, "title": "做完了" },
                { "op": "dep.add", "before": first, "after": after },
                { "op": "task.update", "id": done, "done": true },
                { "op": "plugin.card", "plugin": plugin, "generation": checked["file"], "name": "plan",
                    "card": { "title": "今日计划", "text": "2 项", "tasks": [after, gone, done, first, viewed] } },
            ]),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let plan = json!({ "plugin": plugin, "name": "plan" });
    let listed = t.ok(&s, "next", json!({ "card": plan })).await;
    let said = |t: &serde_json::Value| (t["title"].as_str().unwrap().to_owned(), t["waiting"] == true, t["editable"] != false);
    let tasks: Vec<_> = listed["data"]["tasks"].as_array().unwrap().iter().map(said).collect();
    let as_had =
        [("再做", true, true), ("先做", false, true), ("上课", false, false)].map(|(title, waits, edits)| (title.to_owned(), waits, edits));
    assert_eq!((tasks, &listed["data"]["total"]), (as_had.to_vec(), &json!(3)));
    assert_eq!(t.tool(&s, "next", json!({ "card": plan, "starred": true })).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.tool(&s, "next", json!({ "card": { "plugin": plugin, "name": "other" } })).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn agents_and_widgets_read_the_cards_by_when_their_plugins_were_installed_with_html_as_asked() {
    use crate::plugins::{check, forest, install, package};
    let t = TestApp::new();
    let s = t.admin().await;
    let mut generation = vec![];
    for zip in [forest(), package("1.0.0")] {
        let (_, checked) = check(&t, &s, &zip).await;
        assert_eq!(t.mutate(&s, json!([install(&checked)])).await.status, StatusCode::OK);
        generation.push(checked["file"].clone());
    }
    let (forest, pomodoro) = ("file/forest", "file/pomodoro");
    let card = |plugin: &str, g: usize, name: &str, card: serde_json::Value| json!({ "op": "plugin.card", "plugin": plugin, "generation": generation[g], "name": name, "card": card });
    let r = t
        .mutate(
            &s,
            json!([
                card(
                    pomodoro,
                    1,
                    "today",
                    json!({ "title": "今天", "text": "专注了 75 分钟", "value": "3 个", "progress": 0.6, "html": "<b>3</b>" })
                ),
                card(pomodoro, 1, "a-week", json!({ "title": "本周", "text": "40 个" })),
                card(forest, 0, "trees", json!({ "title": "树", "text": "种了 2 棵" })),
            ]),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let all = t.ok(&s, "cards", json!({})).await;
    assert_eq!(text(&all), ["森林 · 树：种了 2 棵", "番茄钟 · 本周：40 个", "番茄钟 · 今天：3 个，专注了 75 分钟，进度 60%"].join("\n"));
    assert_eq!(
        all["data"][2],
        json!({ "plugin": pomodoro, "name": "today", "title": "今天", "text": "专注了 75 分钟", "value": "3 个", "progress": 0.6 })
    );
    let some = t.ok(&s, "cards", json!({ "plugins": [pomodoro], "html": true })).await;
    let drawn: Vec<_> =
        some["data"].as_array().unwrap().iter().map(|c| (c["name"].as_str().unwrap(), c["html"].as_str(), c["package"].as_str())).collect();
    assert_eq!(drawn, [("a-week", None, None), ("today", Some("<b>3</b>"), generation[1].as_str())]);
    assert!(some["seq"].as_i64().unwrap() > 0);
    assert_eq!(text(&t.ok(&s, "cards", json!({ "plugins": ["file/other"] })).await), "没有插件发布的卡片");
    // As it is now, with what is still to come.
    let to_come = json!({ "at": 253_402_207_200_000_i64, "title": "课程表", "text": "今天的课上完了" });
    let timetable =
        json!({ "title": "课程表", "text": "高数 8:00", "later": [{ "at": 1, "title": "课程表", "text": "英语 10:00" }, to_come] });
    assert_eq!(t.mutate(&s, json!([card(forest, 0, "trees", timetable)])).await.status, StatusCode::OK);
    let now = t.ok(&s, "cards", json!({ "plugins": [forest] })).await;
    assert_eq!(text(&now), "森林 · 课程表：英语 10:00");
    assert_eq!(now["data"], json!([{ "plugin": forest, "name": "trees", "title": "课程表", "text": "英语 10:00", "later": [to_come] }]));
}
