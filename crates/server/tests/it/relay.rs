//! Requests to other sites made for plugins (docs/design/plugins/runtime.md#由-nexttodo-代为请求).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::Ordering;
use std::sync::mpsc;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use flate2::Compression;
use flate2::write::GzEncoder;
use serde_json::{Value, json};

use crate::common::TestApp;
use crate::plugins::{check, install, zipped};

/// A site on this computer, answering the requests in turn with `answers` as they are: its address, and what it was sent.
fn site(answers: Vec<Vec<u8>>) -> (String, mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (sent, requests) = mpsc::channel();
    std::thread::spawn(move || {
        for (s, answer) in listener.incoming().zip(answers) {
            let mut s = BufReader::new(s.unwrap());
            let (mut request, mut length) = (String::new(), 0);
            while !request.ends_with("\r\n\r\n") {
                let start = request.len();
                s.read_line(&mut request).unwrap();
                if let Some(n) = request[start..].to_ascii_lowercase().strip_prefix("content-length:") {
                    length = n.trim().parse().unwrap();
                }
            }
            let mut body = vec![0; length];
            s.read_exact(&mut body).unwrap();
            sent.send(request + &String::from_utf8(body).unwrap()).unwrap();
            s.get_mut().write_all(&answer).unwrap();
        }
    });
    (url, requests)
}

/// Installs a plugin that connects to `sites` for the user signed in with `s`.
async fn connecting(t: &TestApp, s: &str, sites: &[&str]) {
    let manifest = json!({
        "name": { "zh": "日历", "en": "Calendar" }, "description": { "zh": "订阅日历" }, "author": { "name": "A" }, "version": "1.0.0", "api": "1.10",
        "categories": ["integration"], "icon": "icon.svg", "screens": ["phone"], "background": "background.html",
        "permissions": ["network"], "network": sites, "network_reason": { "zh": "读取日历" },
    });
    let (status, checked) =
        check(t, s, &zipped(&[("plugin.json", manifest.to_string()), ("icon.svg", "<svg/>".into()), ("background.html", "x".into())]))
            .await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    assert_eq!(t.mutate(s, json!([install(&checked)])).await.status, StatusCode::OK);
}

/// Has the plugin ask for `asked` with `body`: the status, the first line of the answer, or the refusal, as JSON, and the
/// rest.
async fn fetch(t: &TestApp, s: &str, asked: Value, body: &[u8]) -> (StatusCode, Value, Vec<u8>) {
    let mut ask = json!({ "plugin": "file/calendar", "method": "GET", "headers": [] });
    ask.as_object_mut().unwrap().extend(asked.as_object().unwrap().clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/v1/plugins/fetch")
        .header(header::AUTHORIZATION, format!("Bearer {s}"))
        .header(header::CONTENT_TYPE, "application/octet-stream");
    let (status, _, mut answer) = t.raw(req, Body::from([ask.to_string().as_bytes(), b"\n", body].concat())).await;
    let rest = answer.iter().position(|&b| b == b'\n').map(|at| answer.split_off(at + 1)).unwrap_or_default();
    (status, serde_json::from_slice(&answer).unwrap(), rest)
}

#[tokio::test]
async fn a_plugin_has_requests_made_to_the_sites_it_names() {
    let t = TestApp::new();
    let s = t.admin().await;
    connecting(&t, &s, &["127.0.0.1"]).await;
    t.state.public_only.store(false, Ordering::Relaxed);
    let (url, requests) = site(vec![
        b"HTTP/1.1 207 Multi-Status\r\nx-name: caf\xe9\r\ncontent-length: 7\r\n\r\n<d:a/>\n".to_vec(),
        b"HTTP/1.1 302 Found\r\nlocation: https://example.com/\r\ncontent-length: 0\r\n\r\n".to_vec(),
    ]);

    // Any method, its headers and its body, as they are; and so what comes back.
    let ask =
        json!({ "url": format!("{url}/dav/?a=1"), "method": "PROPFIND", "headers": [["depth", "1"], ["authorization", "Basic YTpi"]] });
    let (status, head, body) = fetch(&t, &s, ask, "<日历/>\n".as_bytes()).await;
    assert_eq!((status, &head["status"], body.as_slice()), (StatusCode::OK, &json!(207), b"<d:a/>\n".as_slice()), "{head}");
    assert!(head["headers"].as_array().unwrap().contains(&json!(["x-name", "café"])), "{head}");
    let sent = requests.recv().unwrap().to_lowercase();
    assert!(sent.starts_with("propfind /dav/?a=1 http/1.1\r\n") && sent.ends_with("\r\n\r\n<日历/>\n"), "{sent}");
    for line in ["depth: 1", "authorization: basic ytpi", "user-agent: nexttodo/"] {
        assert!(sent.contains(&format!("\r\n{line}")), "{line} in {sent}");
    }
    // Where it is sent on to is the page's to ask for, if the plugin names that too.
    let (status, head, _) = fetch(&t, &s, json!({ "url": url }), b"").await;
    assert_eq!((status, &head["status"]), (StatusCode::OK, &json!(302)));
    assert!(!requests.recv().unwrap().contains("content-length"));

    let port = url.rsplit(':').next().unwrap();
    let refused = async |s: &str, asked: Value| {
        let (status, e, _) = fetch(&t, s, asked, b"").await;
        (status, e["message"].as_str().unwrap().to_owned())
    };
    let (status, m) = refused(&s, json!({ "url": format!("http://localhost:{port}/") })).await;
    assert!(status == StatusCode::FORBIDDEN && m.contains("localhost"), "{m}");
    // Whose name is before the `@` is no site.
    assert_eq!(refused(&s, json!({ "url": format!("http://127.0.0.1@localhost:{port}/") })).await.0, StatusCode::FORBIDDEN);
    assert_eq!(refused(&s, json!({ "url": url, "headers": [["Host", "example.com"]] })).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(refused(&s, json!({ "url": url, "method": "CONNECT" })).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(refused(&s, json!({ "url": "file:///etc/passwd" })).await.0, StatusCode::BAD_REQUEST);
    // Not one who hasn't the plugin, nor an agent.
    let bob = t.user(&s, "bob").await;
    assert_eq!(refused(&bob, json!({ "url": url })).await, (StatusCode::FORBIDDEN, "未安装该插件".into()));
    let token = t.call("POST", "/tokens", Some(&s), Some(json!({ "name": "agent", "scope": "write" }))).await.body["secret"].clone();
    assert_eq!(refused(token.as_str().unwrap(), json!({ "url": url })).await.0, StatusCode::FORBIDDEN);
}

/// Several people use a server: none of their plugins is to reach into the network it runs in.
#[tokio::test]
async fn a_plugins_requests_go_to_public_sites_alone() {
    let t = TestApp::new();
    let s = t.admin().await;
    connecting(&t, &s, &["*"]).await;
    for (url, why) in [
        ("http://example.com/", "仅可连接 https:// 的网站"),
        ("https://127.0.0.1:9/", "127.0.0.1 不是公网上的网站，服务器不会连接；内网的网站须由服务器管理员放行"),
        ("https://localhost:9/", "localhost 不是公网上的网站，服务器不会连接；内网的网站须由服务器管理员放行"),
    ] {
        let (status, e, _) = fetch(&t, &s, json!({ "url": url }), b"").await;
        assert_eq!((status, e["message"].as_str().unwrap()), (StatusCode::BAD_GATEWAY, why), "{url}");
    }
}

#[tokio::test]
async fn an_answer_too_long_once_unpacked_is_none() {
    let t = TestApp::new();
    let s = t.admin().await;
    connecting(&t, &s, &["*"]).await;
    t.state.public_only.store(false, Ordering::Relaxed);
    let packed = |bytes: usize| {
        let mut z = GzEncoder::new(Vec::new(), Compression::fast());
        z.write_all(&vec![b'a'; bytes]).unwrap();
        let z = z.finish().unwrap();
        [format!("HTTP/1.1 200 OK\r\ncontent-encoding: gzip\r\ncontent-length: {}\r\n\r\n", z.len()).into_bytes(), z].concat()
    };
    const MOST: usize = 20 * 1024 * 1024;
    let (url, _requests) = site(vec![packed(MOST), packed(MOST + 1)]);
    let (status, head, body) = fetch(&t, &s, json!({ "url": url }), b"").await;
    assert_eq!((status, body.len()), (StatusCode::OK, MOST), "{head}");
    let (status, e, _) = fetch(&t, &s, json!({ "url": url }), b"").await;
    assert_eq!((status, e["message"].as_str().unwrap()), (StatusCode::BAD_GATEWAY, "127.0.0.1 的答复超过 20 MB"));
}

#[tokio::test]
async fn an_answer_without_a_body_is_whole_though_said_to_be_gzip() {
    let t = TestApp::new();
    let s = t.admin().await;
    connecting(&t, &s, &["127.0.0.1"]).await;
    t.state.public_only.store(false, Ordering::Relaxed);
    let answers = [
        "HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n",
        "HTTP/1.1 200 OK\r\ncontent-encoding: gzip\r\ncontent-length: 100\r\n\r\n",
        "HTTP/1.1 304 Not Modified\r\ncontent-encoding: gzip\r\ncontent-length: 100\r\n\r\n",
        "HTTP/1.1 101 Switching Protocols\r\nupgrade: x\r\nconnection: upgrade\r\n\r\n",
    ];
    let (url, requests) = site(answers.map(|a| a.as_bytes().to_vec()).to_vec());
    let (_, head, _) = fetch(&t, &s, json!({ "url": url, "method": "HEAD" }), b"").await;
    assert!(head["headers"].as_array().unwrap().contains(&json!(["content-length", "100"])), "{head}");
    assert!(requests.recv().unwrap().to_lowercase().contains("accept-encoding: identity"));
    for (method, answered) in [("HEAD", 200), ("GET", 304)] {
        let (status, head, body) = fetch(&t, &s, json!({ "url": url, "method": method }), b"").await;
        assert_eq!((status, &head["status"], body.len()), (StatusCode::OK, &json!(answered), 0), "{head}");
    }
    // None a page can have.
    let (status, e, _) = fetch(&t, &s, json!({ "url": url }), b"").await;
    assert_eq!((status, &e["message"]), (StatusCode::BAD_GATEWAY, &json!("127.0.0.1 的答复无效：状态码 101")));
}

#[tokio::test]
async fn a_users_plugins_make_300_requests_a_minute_at_most() {
    let t = TestApp::new();
    let s = t.admin().await;
    let ask = async || fetch(&t, &s, json!({ "url": "https://example.com/" }), b"").await.0;
    for _ in 0..300 {
        assert_eq!(ask().await, StatusCode::FORBIDDEN, "it has no plugin");
    }
    assert_eq!(ask().await, StatusCode::TOO_MANY_REQUESTS);
    t.advance(60_000);
    assert_eq!(ask().await, StatusCode::FORBIDDEN);
}
