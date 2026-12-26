//! Tags on tasks (docs/design/tags.md): added and taken off, filtered and searched by, renamed and
//! deleted with the user's settings for them, and undone.

use axum::http::StatusCode;
use serde_json::{Value, json};

use super::{numbers, text};
use crate::common::TestApp;

#[tokio::test]
async fn tags_go_on_in_order_and_come_off_and_tasks_are_found_by_them() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "买牛奶", "tags": ["#早上", "出门"] })).await;
    t.ok(&s, "add", json!({ "title": "打电话给妈妈" })).await;
    let tags = async |n: i64| t.ok(&s, "show", json!({ "task": n })).await["data"]["tags"].clone();
    assert_eq!(tags(1).await, json!(["早上", "出门"]));
    // One there stays where it is; new ones go after.
    t.ok(&s, "edit", json!({ "task": 1, "tag": ["电话", "早上"], "untag": ["出门"] })).await;
    assert_eq!(tags(1).await, json!(["早上", "电话"]));
    let many: Vec<String> = (1..=9).map(|i| format!("标签{i}")).collect();
    let r = t.tool(&s, "edit", json!({ "task": 1, "tag": many })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.body["message"].as_str().unwrap().contains("标签最多 10 个"), "{}", r.body);
    assert_eq!(tags(1).await, json!(["早上", "电话"]), "none of it went on");
    assert_eq!(t.tool(&s, "edit", json!({ "task": 1, "tag": ["早 上"] })).await.status, StatusCode::BAD_REQUEST);

    let next = async |tags: Value| numbers(&t.ok(&s, "next", json!({ "tags": tags })).await["data"]["tasks"]);
    assert_eq!(next(json!(["电话", "别的"])).await, [1], "any of them");
    assert_eq!(next(json!([])).await.len(), 2);
    assert_eq!(text(&t.ok(&s, "next", json!({ "tags": ["别的"] })).await), "暂无带这些标签的可做事项。");
    let found = async |q: &str| numbers(&t.ok(&s, "search", json!({ "query": q })).await["data"]["tasks"]);
    assert_eq!(found("#早上").await, [1]);
    assert_eq!(found("#早上 #电话 牛奶").await, [1], "each tag, and the rest in the title");
    assert_eq!(found("#早上 妈妈").await, Vec::<i64>::new());
    assert_eq!(found("电话").await, [2], "a word without # is looked for in the text, not the tags");

    // Undone, only what it put on comes off: one put on since stays.
    let added = t.ok(&s, "edit", json!({ "task": 2, "tag": ["家里"] })).await;
    t.ok(&s, "edit", json!({ "task": 2, "tag": ["周末"] })).await;
    t.ok(&s, "undo", json!({ "batch": added["data"]["batch"] })).await;
    assert_eq!(tags(2).await, json!(["周末"]));
    t.ok(&s, "edit", json!({ "task": 2, "untag": ["周末"] })).await;

    let listed = t.ok(&s, "tags", json!({})).await;
    assert_eq!(text(&listed), "早上 · 1 项待办，共 1 项\n电话 · 1 项待办，共 1 项");
}

#[tokio::test]
async fn renaming_or_deleting_a_tag_changes_what_the_user_may_and_their_settings_and_undoing_puts_them_back() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let bob = t.user(&alice, "bob").await;
    t.ok(&alice, "add", json!({ "title": "买瓷砖", "folder": "/装修", "tags": ["早上"] })).await;
    t.ok(&alice, "share", json!({ "folder": "/装修", "users": ["bob"], "view": true })).await;
    t.ok(&bob, "add", json!({ "title": "跑步", "tags": ["早上", "运动"] })).await;
    // With the root among them, every folder.
    t.ok(&bob, "set_prefs", json!({ "filters": [{ "name": "早晨", "folders": ["/", "@alice/装修"], "tags": ["早上"] }] })).await;
    let styled = t.ok(&bob, "tag", json!({ "name": "早上", "color": "red", "mark": true, "countdown": true })).await;
    assert!(text(&styled).contains("标签的颜色和标记：#早上（red，在月历上标出，倒数日）"), "{}", text(&styled));
    let tags = async |who: &str, task: Value| t.ok(who, "show", json!({ "task": task })).await["data"]["tags"].clone();
    let settings = async || {
        let prefs = t.ok(&bob, "prefs", json!({})).await;
        let styles = t.ok(&bob, "tags", json!({})).await["data"]["tags"].clone();
        (prefs["data"]["filters"].clone(), styles)
    };

    let renamed = t.ok(&bob, "tag", json!({ "name": "早上", "rename": "晨间" })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["晨间", "运动"]), "in its place");
    assert_eq!(tags(&alice, json!(1)).await, json!(["早上"]), "where bob can only view it, it stays");
    let log = t.ok(&bob, "log", json!({ "batch": renamed["data"]["batch"] })).await;
    assert!(
        text(&log).ends_with("\n  修改 #1 跑步\n    标签：早上、运动 → 晨间、运动\n  标签改名 #早上 → #晨间\n  修改筛选 早晨"),
        "{}",
        text(&log)
    );
    let (filters, styles) = settings().await;
    assert_eq!(filters, json!([{ "name": "早晨", "folders": [], "tags": ["晨间"] }]));
    assert_eq!(
        styles,
        json!([
            { "name": "早上", "open": 1, "all": 1 },
            { "name": "晨间", "open": 1, "all": 1, "color": "red", "mark": true, "countdown": true },
            { "name": "运动", "open": 1, "all": 1 },
        ])
    );
    t.ok(&bob, "undo", json!({ "batch": renamed["data"]["batch"] })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["早上", "运动"]));
    let (filters, styles) = settings().await;
    assert_eq!(filters[0]["tags"], json!(["早上"]), "the filter comes back with it");
    assert_eq!(styles[0], json!({ "name": "早上", "open": 2, "all": 2, "color": "red", "mark": true, "countdown": true }));

    // Its tasks' tags changed since, only the settings go back, and undoing says so.
    let renamed = t.ok(&bob, "tag", json!({ "name": "早上", "rename": "晨间" })).await;
    t.ok(&bob, "edit", json!({ "task": 1, "untag": ["晨间"], "tag": ["早上", "户外"] })).await;
    let undone = t.ok(&bob, "undo", json!({ "batch": renamed["data"]["batch"] })).await;
    let said = "标签改名 #晨间 → #早上\n修改筛选 早晨\n保留之后的修改：#1 跑步（标签）\n";
    assert!(text(&undone).starts_with(said), "{}", text(&undone));
    t.ok(&bob, "edit", json!({ "task": 1, "untag": ["早上", "运动", "户外"] })).await;
    t.ok(&bob, "edit", json!({ "task": 1, "tag": ["早上", "运动"] })).await;

    // Deleted, a filter keeps it rather than show more than it did; its style goes, and comes back.
    let deleted = t.ok(&bob, "tag", json!({ "name": "早上", "delete": true })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["运动"]));
    let (filters, styles) = settings().await;
    assert_eq!(filters[0]["tags"], json!(["早上"]));
    assert_eq!(styles[0], json!({ "name": "早上", "open": 1, "all": 1 }), "on alice's task still, without its style");
    let back = t.ok(&bob, "undo", json!({ "batch": deleted["data"]["batch"] })).await;
    assert_eq!(tags(&bob, json!(1)).await, json!(["早上", "运动"]), "as they were, nothing changed since");
    assert_eq!(settings().await.1[0]["color"], "red");
    t.ok(&bob, "undo", json!({ "batch": back["data"]["batch"] })).await;
    assert_eq!(settings().await.1[0], json!({ "name": "早上", "open": 1, "all": 1 }), "undoing that deletes it again");

    // By plugins' badges too, any of each plugin's.
    let badges = json!({ "file/quadrants": ["重要且紧急", "重要"] });
    t.ok(&bob, "set_prefs", json!({ "filters": [{ "name": "要紧", "badges": badges }] })).await;
    assert_eq!(settings().await.0, json!([{ "name": "要紧", "folders": [], "tags": [], "badges": badges }]));

    // Taken out too, the root then kept with them; a tag taken out follows it renamed.
    t.ok(&bob, "add", json!({ "title": "看天", "folder": "/天气" })).await;
    let but = json!([{ "name": "别的", "folders": ["/"], "except_folders": ["/天气"], "except_tags": ["运动"] }]);
    t.ok(&bob, "set_prefs", json!({ "filters": but })).await;
    let prefs = t.ok(&bob, "prefs", json!({})).await;
    assert_eq!(
        prefs["data"]["filters"],
        json!([{ "name": "别的", "folders": ["/"], "tags": [], "except_folders": ["/天气"], "except_tags": ["运动"] }])
    );
    assert!(text(&prefs).contains("别的（不含 /天气、不含 #运动）"), "{}", text(&prefs));
    t.ok(&bob, "tag", json!({ "name": "运动", "rename": "锻炼" })).await;
    assert_eq!(settings().await.0[0]["except_tags"], json!(["锻炼"]));
    let root = t.tool(&bob, "set_prefs", json!({ "filters": [{ "name": "空", "except_folders": ["/"] }] })).await;
    assert_eq!(root.status, StatusCode::BAD_REQUEST);

    // Settings changed as such are not undone.
    let set = t.ok(&bob, "set_prefs", json!({ "filters": [] })).await;
    t.ok(&bob, "undo", json!({ "batch": set["data"]["batch"] })).await;
    assert_eq!(settings().await.0, json!([]));
}

#[tokio::test]
async fn a_kept_filter_lists_by_its_name_what_its_page_shows() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "买菜", "due": "2026-11-12" })).await;
    t.ok(&s, "add", json!({ "title": "读书" })).await;
    t.ok(&s, "add", json!({ "title": "写初稿", "folder": "/工作" })).await;
    t.ok(&s, "add", json!({ "title": "定稿", "folder": "/工作", "due": "2026-11-13", "after": [3] })).await;
    let kept = json!([
        { "name": "收集箱", "folders": ["/"], "direct": true, "page": true },
        { "name": "明天", "due": "tomorrow", "page": true },
        { "name": "全部的" },
    ]);
    let set = t.ok(&s, "set_prefs", json!({ "filters": kept })).await;
    assert!(text(&set).contains("收集箱（/、不含子文件夹），显示为页面；明天（明天），显示为页面；全部的（全部）"), "{}", text(&set));

    let next = async |args: Value| {
        let mut args = args;
        args["today"] = "2026-11-12".into();
        let next = t.ok(&s, "next", args).await;
        (numbers(&next["data"]["tasks"]), next["data"].get("waiting").map(numbers), text(&next).to_owned())
    };
    assert_eq!(next(json!({ "filter": "收集箱" })).await.0, [1, 2], "only what is right in the root");
    let (ready, waiting, said) = next(json!({ "filter": "明天", "waiting": true })).await;
    assert_eq!((ready, waiting), (vec![3], Some(vec![4])), "what is to be made by then, and what waits for it");
    assert!(said.contains("\n\n等待中 1 项：\n") && said.contains("#4 [等 1 项] 定稿"), "{said}");
    assert_eq!(next(json!({ "filter": "全部的", "waiting": true })).await.1, Some(vec![4]));
    assert_eq!(next(json!({ "folders": ["/工作"], "due": "none" })).await.2, "暂无没有截止时间的可做事项。");
    assert_eq!(next(json!({ "direct": true, "due": "today" })).await.0, [1], "as given, without keeping it");

    let field = async |tool: &str, args: Value| {
        let r = t.tool(&s, tool, args).await;
        (r.status, r.body["details"]["field"].as_str().map(str::to_owned))
    };
    let one = |f: &str| (StatusCode::BAD_REQUEST, Some(f.to_owned()));
    assert_eq!(field("next", json!({ "filter": "明天", "tags": ["早上"] })).await, one("filter"), "it says it all");
    assert_eq!(field("next", json!({ "filter": "全部的", "due": "today" })).await, one("filter"));
    assert_eq!(field("next", json!({ "within": 1, "due": "today" })).await, one("due"));
    assert_eq!(field("agenda", json!({ "filter": "明天" })).await, one("filter"), "the days are its own to give");
    assert_eq!(numbers(&t.ok(&s, "agenda", json!({ "filter": "收集箱", "from": "2026-11-12" })).await["data"]["days"][0]["tasks"]), [1]);
    let gone = t.tool(&s, "next", json!({ "filter": "昨天" })).await;
    assert_eq!((gone.status, gone.body["message"].as_str()), (StatusCode::NOT_FOUND, Some("未找到筛选“昨天”，现有 收集箱、明天、全部的")));

    // Its page stays the one the devices have arranged as long as its name does.
    let pages = async || {
        let filters = t.snapshot(&s).await["prefs"]["filters"].clone();
        filters.as_array().unwrap().iter().map(|f| (f["name"].clone(), f["page"].clone())).collect::<Vec<_>>()
    };
    let before = pages().await;
    assert!(before[0].1.is_string() && before[0].1 != before[1].1 && before[2].1.is_null(), "{before:?}");
    let again = json!([{ "name": "明天", "due": "tomorrow", "starred": true, "page": true }, { "name": "收集箱", "direct": true }]);
    t.ok(&s, "set_prefs", json!({ "filters": again })).await;
    assert_eq!(pages().await, [before[1].clone(), (json!("收集箱"), Value::Null)]);
}

#[tokio::test]
async fn a_kept_filter_picks_by_state_all_its_tags_who_and_how_long_untouched() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "量尺寸", "tags": ["周末", "在家"] })).await;
    t.ok(&s, "add", json!({ "title": "下单", "tags": ["周末"], "after": [1] })).await;
    let kept = json!([
        { "name": "等待中", "state": "waiting", "page": true },
        { "name": "周末在家", "tags": ["周末", "在家"], "every_tag": true },
        { "name": "我的", "assignee": "me", "idle": 30 },
        { "name": "没人管", "assignee": "nobody" },
    ]);
    let set = t.ok(&s, "set_prefs", json!({ "filters": kept })).await;
    let said = "等待中（等待中），显示为页面；周末在家（#周末+#在家）；我的（我负责、30 天没动）；没人管（无人负责）";
    assert!(text(&set).contains(said), "{}", text(&set));
    let told = t.ok(&s, "prefs", json!({})).await["data"]["filters"].clone();
    assert_eq!(
        (&told[0]["state"], &told[1]["every_tag"], &told[2]["assignee"], &told[2]["idle"], &told[3]["assignee"]),
        (&json!("waiting"), &json!(true), &json!("me"), &json!(30), &json!("nobody"))
    );
    t.ok(&s, "set_prefs", json!({ "filters": told })).await;

    let waiting = t.ok(&s, "next", json!({ "filter": "等待中" })).await;
    assert_eq!(
        (numbers(&waiting["data"]["tasks"]), numbers(&waiting["data"]["waiting"])),
        (vec![], vec![2]),
        "without asking for those too"
    );
    assert_eq!(numbers(&t.ok(&s, "next", json!({ "filter": "周末在家" })).await["data"]["tasks"]), [1]);
    assert_eq!(numbers(&t.ok(&s, "next", json!({ "tags": ["周末", "在家"], "every_tag": true })).await["data"]["tasks"]), [1]);
    assert_eq!(
        numbers(&t.ok(&s, "next", json!({ "assignee": "nobody" })).await["data"]["tasks"]),
        Vec::<i64>::new(),
        "none of one's own, which nobody else could do"
    );
    assert_eq!(t.tool(&s, "agenda", json!({ "filter": "等待中" })).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.tool(&s, "next", json!({ "assignee": "bob" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.tool(&s, "next", json!({ "idle": 0 })).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_tag_made_before_any_task_has_it_stays_until_deleted() {
    let t = TestApp::new();
    let alice = t.admin().await;
    let listed = async || t.ok(&alice, "tags", json!({})).await["data"]["tags"].clone();
    t.ok(&alice, "tag", json!({ "name": "纪念日" })).await;
    assert_eq!(listed().await, json!([{ "name": "纪念日", "open": 0, "all": 0 }]));
    assert_eq!(t.tool(&alice, "tag", json!({ "name": "纪念日" })).await.status, StatusCode::CONFLICT);
    t.ok(&alice, "tag", json!({ "name": "纪念日", "color": "red" })).await;
    t.ok(&alice, "tag", json!({ "name": "纪念日", "color": null })).await;
    assert_eq!(listed().await, json!([{ "name": "纪念日", "open": 0, "all": 0 }]), "without its colour it stays");
    t.ok(&alice, "tag", json!({ "name": "纪念日", "delete": true })).await;
    assert_eq!(listed().await, json!([]));
    t.ok(&alice, "add", json!({ "title": "跑步", "tags": ["早上"] })).await;
    assert_eq!(t.tool(&alice, "tag", json!({ "name": "早上" })).await.status, StatusCode::CONFLICT, "one a task has is there too");
}

#[tokio::test]
async fn the_history_tells_of_tags_no_task_has_and_of_the_filters_by_them() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "tag", json!({ "name": "报销", "color": "pink" })).await;
    t.ok(&s, "tag", json!({ "name": "记账", "color": "cyan" })).await;
    t.ok(&s, "set_prefs", json!({ "filters": [{ "name": "钱", "tags": ["报销"], "page": true }] })).await;
    let head = async || t.ok(&s, "log", json!({ "limit": 1 })).await["data"][0]["head"].clone();

    let renamed = t.ok(&s, "tag", json!({ "name": "报销", "rename": "报账" })).await;
    let batch = renamed["data"]["batch"].as_i64().unwrap();
    assert_eq!(text(&renamed), format!("标签改名 #报销 → #报账\n修改筛选 钱\n批次 {batch}，可撤销"));
    let kinds: Vec<&str> = renamed["data"]["changes"].as_array().unwrap().iter().map(|c| c["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["tag_renamed", "filter_edited"]);
    assert_eq!(head().await["title"], "#报销 → #报账");
    // Merged into another, it is told as such; undone, it is there again.
    let merged = t.ok(&s, "tag", json!({ "name": "报账", "rename": "记账" })).await;
    assert!(text(&merged).starts_with("合并标签 #报账 → #记账\n修改筛选 钱\n"), "{}", text(&merged));
    assert_eq!(head().await["title"], "#报账 → #记账");
    let back = t.ok(&s, "undo", json!({ "batch": merged["data"]["batch"] })).await;
    assert!(text(&back).starts_with("新建标签 #报账\n修改筛选 钱\n"), "{}", text(&back));
    assert_eq!(head().await["title"], "撤销：#报账 → #记账");
    // In one batch, each with the one it went into.
    t.ok(&s, "tag", json!({ "name": "发票", "color": "blue" })).await;
    let rename = |from: &str, to: &str| json!({ "op": "tag.rename", "from": from, "to": to });
    let r = t.mutate(&s, json!([rename("报账", "记账"), rename("记账", "报账"), rename("报账", "发票")])).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let batch = t.ok(&s, "log", json!({ "limit": 1 })).await["data"][0].clone();
    assert_eq!(batch["changes"], json!(["标签改名 #记账 → #报账", "合并 2 个标签：#报账 → #记账、#报账 → #发票", "修改筛选 钱"]));
    t.ok(&s, "undo", json!({ "batch": batch["batch"] })).await;
    // How one looks, a setting, is told as it is.
    assert!(text(&t.ok(&s, "tag", json!({ "name": "报账", "color": "red" })).await).starts_with("设置已修改"));
}

#[tokio::test]
async fn tags_go_into_groups_and_in_order_and_keep_their_place_as_they_change() {
    let t = TestApp::new();
    let alice = t.admin().await;
    t.ok(&alice, "add", json!({ "title": "跑步", "tags": ["早上", "出门", "生日"] })).await;
    let order = async || {
        let prefs = t.ok(&alice, "prefs", json!({})).await;
        let styles = prefs["data"]["tag_styles"].as_array().cloned().unwrap_or_default();
        styles
            .iter()
            .map(|s| format!("{}{}", s["name"].as_str().unwrap(), s["group"].as_str().map(|g| format!("@{g}")).unwrap_or_default()))
            .collect::<Vec<_>>()
    };
    t.ok(&alice, "tag", json!({ "name": "早上", "group": "场景" })).await;
    t.ok(&alice, "tag", json!({ "name": "生日", "group": "日子" })).await;
    t.ok(&alice, "tag", json!({ "name": "出门", "group": "场景" })).await;
    assert_eq!(order().await, ["早上@场景", "出门@场景", "生日@日子"], "last in its group");
    t.ok(&alice, "tag", json!({ "name": "生日", "before": "早上" })).await;
    assert_eq!(order().await, ["生日@场景", "早上@场景", "出门@场景"], "before it, in its group");
    t.ok(&alice, "tag", json!({ "name": "早上", "color": "red" })).await;
    t.ok(&alice, "tag", json!({ "name": "早上", "rename": "晨间" })).await;
    assert_eq!(order().await, ["生日@场景", "晨间@场景", "出门@场景"], "restyled and renamed where it was");
    t.ok(&alice, "tag", json!({ "name": "生日", "group": null })).await;
    assert_eq!(order().await, ["晨间@场景", "出门@场景", "生日"]);
    let listed = t.ok(&alice, "tags", json!({})).await;
    assert!(listed["data"]["tags"].as_array().unwrap().iter().any(|v| v["name"] == "出门" && v["group"] == "场景"));
    assert!(listed["text"].as_str().unwrap_or_default().contains("出门 · 1 项待办，共 1 项 · 分组 场景"), "{listed}");
    for bad in [
        json!({ "name": "出门", "before": "出门" }),
        json!({ "name": "出门", "group": "场景", "before": "晨间" }),
        json!({ "name": "出门", "before": "没有" }),
    ] {
        assert_ne!(t.tool(&alice, "tag", bad.clone()).await.status, StatusCode::OK, "{bad}");
    }
}

#[tokio::test]
async fn a_star_is_the_tasks_own_and_lists_pick_by_it() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "交房租", "starred": true, "tags": ["⭐"] })).await;
    t.ok(&s, "add", json!({ "title": "买菜" })).await;
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert_eq!((&shown["data"]["starred"], &shown["data"]["tags"]), (&json!(true), &json!(["⭐"])), "a tag ⭐ is a tag like any");
    assert!(text(&shown).starts_with("#1 [可做] 交房租 ⭐"), "{}", text(&shown));
    assert_eq!(t.ok(&s, "show", json!({ "task": 2 })).await["data"].get("starred"), None);

    let next = async |args: Value| numbers(&t.ok(&s, "next", args).await["data"]["tasks"]);
    assert_eq!(next(json!({ "starred": true })).await, [1]);
    assert_eq!(next(json!({ "starred": true, "tags": ["早上"] })).await, Vec::<i64>::new(), "both");
    let starred = t.ok(&s, "edit", json!({ "task": 2, "starred": true })).await;
    assert_eq!(starred["data"]["changes"][0]["kind"], "task_starred", "{}", starred["data"]);
    assert_eq!(next(json!({ "starred": true })).await.len(), 2);
    t.ok(&s, "undo", json!({ "batch": starred["data"]["batch"] })).await;
    assert_eq!(next(json!({ "starred": true })).await, [1]);
    let unstarred = t.ok(&s, "edit", json!({ "task": 1, "starred": false })).await;
    assert_eq!(unstarred["data"]["changes"][0]["kind"], "task_unstarred", "{}", unstarred["data"]);
    assert_eq!(text(&t.ok(&s, "next", json!({ "starred": true })).await), "暂无标了星的可做事项。");
    t.ok(&s, "undo", json!({ "batch": unstarred["data"]["batch"] })).await;

    t.ok(&s, "done", json!({ "tasks": [1] })).await;
    let recap = t.ok(&s, "recap", json!({ "starred": true })).await;
    assert!(text(&recap).contains("#1 交房租 ⭐"), "{}", text(&recap));
    t.ok(&s, "reopen", json!({ "tasks": [1] })).await;
    let copied = t.ok(&s, "copy", json!({ "task": 1 })).await;
    let copy = t.ok(&s, "show", json!({ "task": 3 })).await;
    assert_eq!(copy["data"]["starred"], json!(true), "{}", text(&copied));

    // Kept as a filter, it picks the starred ones too.
    t.ok(&s, "set_prefs", json!({ "filters": [{ "name": "重要", "starred": true }] })).await;
    assert_eq!(
        t.ok(&s, "prefs", json!({})).await["data"]["filters"],
        json!([{ "name": "重要", "folders": [], "tags": [], "starred": true }])
    );
}
