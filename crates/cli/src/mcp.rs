//! Bridges MCP over stdio to the server's HTTP `/mcp` endpoint.

use crate::here;
use crate::printable;
use crate::server::{Call, connect};
use crate::skill_reminder;
use nexttodo_core::tr;
use serde_json::{Value, json};
use std::io::Write;

/// An MCP server on stdin and stdout that hands each message to the server's `/mcp` and its reply
/// back: for local mode, whose address changes each time the app starts. The address is read again
/// for each message, so a restart of the app is no break. Nothing is retried here: the agent sends a
/// write again with its `request_id`, given one here to be told should the answer be lost
/// (docs/agent.md#重试). Only messages go to stdout; what went
/// wrong goes to stderr, and as an error reply to a request.
pub fn mcp() -> anyhow::Result<()> {
    // Agreed on in `initialize`, and sent with every message after it.
    let mut version: Option<String> = None;
    // Said once, after the first tool's answer.
    let mut reminder = skill_reminder();
    // As the server listed them last.
    let mut tools = Vec::new();
    for line in std::io::stdin().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let mut message: Value = match serde_json::from_str(&line) {
            Ok(m) => m,
            Err(e) => {
                answer(&error(&Value::Null, -32700, &tr!("不是 JSON：{{error}}", error = e)))?;
                continue;
            }
        };
        let (mut id, mut runs) = (None, false);
        if message["method"] == "tools/call" {
            let tool = tools.iter().find(|t: &&Value| t["name"] == message["params"]["name"]).unwrap_or(&Value::Null);
            let Some(args) = arguments(&mut message) else {
                if let Some(id) = message.get("id") {
                    answer(&error(id, -32602, &tr!("arguments 须为 JSON 对象")))?;
                }
                continue;
            };
            // Agents seldom say what day and time it is: through here, they are this computer's.
            if args["today"].is_null() && args["time"].is_null() {
                here(args);
            }
            if tool["inputSchema"]["properties"]["request_id"].is_object() {
                if args["request_id"].is_null() {
                    args["request_id"] = uuid::Uuid::now_v7().to_string().into();
                }
                id = args["request_id"].as_str().map(str::to_owned);
            } else {
                runs = tool["annotations"]["readOnlyHint"] == false;
            }
        }
        let call = match &id {
            Some(id) => Call::Write(id),
            None if runs => Call::Run,
            None => Call::Read,
        };
        match forward(call, &message.to_string(), version.as_deref()) {
            Ok(Some(mut reply)) => {
                if message["method"] == "initialize" {
                    version = reply["result"]["protocolVersion"].as_str().map(str::to_owned);
                }
                if let Some(list) = reply["result"]["tools"].as_array().filter(|_| message["method"] == "tools/list") {
                    tools = list.clone();
                }
                // Not into an error, which has no result.
                if message["method"] == "tools/call"
                    && let Some(content) = reply.get_mut("result").and_then(|r| r.get_mut("content")).and_then(Value::as_array_mut)
                    && let Some(text) = reminder.take()
                {
                    content.push(json!({ "type": "text", "text": text }));
                }
                answer(&reply)?;
            }
            // A notification, or a reply to the server.
            Ok(None) => {}
            Err(e) => {
                let e = printable(&format!("{e:#}"));
                eprintln!("{}", tr!("错误：{{message}}", message = e));
                if let Some(id) = message.get("id").filter(|_| message.get("method").is_some()) {
                    answer(&error(id, -32000, &e))?;
                }
            }
        }
    }
    Ok(())
}

/// The arguments of the tool `message` calls, none given an empty object; `None` when they are anything else.
fn arguments(message: &mut Value) -> Option<&mut Value> {
    let args = message.get_mut("params")?.as_object_mut()?.entry("arguments").or_insert(Value::Null);
    if args.is_null() {
        *args = json!({});
    }
    args.is_object().then_some(args)
}

/// Posts one message to the server, found again for each: its reply, or none when it accepted a
/// notification.
fn forward(call: Call, message: &str, version: Option<&str>) -> anyhow::Result<Option<Value>> {
    let (server, token) = connect()?;
    server.mcp(&token, call, message, version)
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Writes a message to stdout, one line each.
fn answer(message: &Value) -> anyhow::Result<()> {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{message}")?;
    out.flush()?;
    Ok(())
}
