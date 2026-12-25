// 需求管家（控制 agent）接入：tools\gdagent（Python）的 agent-plan / agent-run 两个机读口。
//
// 契约（源自 tools\gdagent\live.py 与 tools\panel-cs\Panel.Agent.cs）：
//   * stdout 只有一行 JSON 信封；人话 / 日志在 stderr；
//   * agent-plan --ask <一句话>：第一击。改配置/预览/查表这类当场办，要真跑一轮的步骤只列进计划 items；
//     回 {ok, why, reply, plan_id, created, items:[{desc,args}]}；plan 落盘 state\agent\plans\<plan_id>.json；
//   * agent-run --plan <plan_id>：第二击。按代号取回计划，逐条重新过白名单闸再跑；回 {ok, why, plan_id, created,
//     results:[{desc,args,status,exit,detail}]}；
//   * plan_id 形状 = ^\d{8}-\d{6}-[0-9a-f]{4}$（拼进文件名前必须先验形状）。
//
// gdops 不重算任何判定：能不能跑、改哪些键、闸怎麼拦，全由 Python 引擎说了算。这里只做三件事：
// 找 Python 3、起子进程拿信封、读 state\agent 下只读的 journal / plans 给界面看。
//
// 安全：不把 settings 原文或 key 传给前端；子进程环境里 PYTHONPATH 指向 <root>\tools（不用改 cwd）。
// 注意：真跑一轮的步骤（agent-run）会启动游戏/助手 —— 所以 agent_run 先看运行锁（live::run_lock），
// 有一轮在跑就拒；同一时刻只允许一个管家请求（AGENT_BUSY）。

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

static AGENT_BUSY: AtomicBool = AtomicBool::new(false);

fn root() -> Result<PathBuf, String> {
    crate::live::find_root().ok_or_else(|| "找不到仓库根目录（把 gdops.exe 放进仓库，或设 GDOPS_ROOT）".to_string())
}

fn plan_id_ok(id: &str) -> bool {
    // 不引 regex crate：手判形状 20260929-121530-ab12
    let b = id.as_bytes();
    if b.len() != 20 { return false; }
    for (i, &c) in b.iter().enumerate() {
        let ok = match i {
            8 | 15 => c == b'-',
            16..=19 => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
            _ => c.is_ascii_digit(),
        };
        if !ok { return false; }
    }
    true
}

fn python_usable(exe: &Path) -> bool {
    if !exe.is_file() { return false; }
    // 与 panel-cs Agent.cs PythonUsable 同一句探针：退出码 0 且输出正好是 "3"。
    let mut cmd = std::process::Command::new(exe);
    cmd.args(["-c", "import sys; print(sys.version_info[0])"]);
    let Ok((code, out, _)) = crate::control::run_capture(&mut cmd, Duration::from_secs(20)) else { return false; };
    code == 0 && out.iter().any(|l| l.trim() == "3")
}

fn find_python(root: &Path) -> Option<PathBuf> {
    let mut cands: Vec<PathBuf> = Vec::new();
    // 1) settings.runtime.pythonExe
    if let Ok(Some(s)) = crate::assist::read_settings_pub(root) {
        if let Some(p) = s.pointer("/runtime/pythonExe").and_then(|v| v.as_str()).map(str::trim).filter(|x| !x.is_empty()) {
            cands.push(PathBuf::from(p.trim_matches('"')));
        }
    }
    // 2) GD_PYTHON
    if let Ok(v) = std::env::var("GD_PYTHON") {
        let t = v.trim().trim_matches('"').to_string();
        if !t.is_empty() { cands.push(PathBuf::from(t)); }
    }
    // 3) state\python\python.exe
    cands.push(root.join("state").join("python").join("python.exe"));
    // 4) PATH 上的 python.exe / py.exe（跳过 WindowsApps 商店占位）
    if let Ok(path_var) = std::env::var("PATH") {
        for name in ["python.exe", "py.exe"] {
            for dir in path_var.split(';') {
                let d = dir.trim().trim_matches('"');
                if d.is_empty() || d.to_ascii_lowercase().contains("\\windowsapps\\") { continue; }
                cands.push(Path::new(d).join(name));
            }
        }
    }
    for c in cands {
        if python_usable(&c) { return Some(c); }
    }
    None
}

/// 跑一次 gdagent 机读口，返回 (exit, stdout 行, stderr 行)。
fn run_gdagent(root: &Path, py: &Path, args: &[String], secs: u64) -> Result<(i32, Vec<String>, Vec<String>), String> {
    let mut cmd = std::process::Command::new(py);
    cmd.current_dir(root);
    for a in args { cmd.arg(a); }
    // PYTHONPATH = <root>\tools (+ 已有)，PYTHONIOENCODING=utf-8（Windows 码页 GBK 不乱码）
    let tools = root.join("tools");
    let mut pp = tools.to_string_lossy().to_string();
    if let Ok(old) = std::env::var("PYTHONPATH") { if !old.is_empty() { pp.push(';'); pp.push_str(&old); } }
    cmd.env("PYTHONPATH", pp);
    cmd.env("PYTHONIOENCODING", "utf-8");
    // 兜底：模型层读 key（env DASHSCOPE_API_KEY 优先）—— 传下去（只读）
    crate::control::run_capture(&mut cmd, Duration::from_secs(secs))
}

/// 从 stdout 行里找最后一条能解析成对象的 JSON（信封）；找不到说明 gdagent 没吐信封。
fn parse_envelope(out: &[String]) -> Result<Value, String> {
    for l in out.iter().rev() {
        let t = l.trim();
        if !t.starts_with('{') { continue; }
        if let Ok(v) = serde_json::from_str::<Value>(t) {
            if v.is_object() { return Ok(v); }
        }
    }
    Err("gdagent 没有吐出 JSON 信封（见 stderr）".to_string())
}

fn tail(n: usize, lines: &[String]) -> Vec<String> {
    let start = lines.len().saturating_sub(n);
    lines[start..].to_vec()
}

fn busy_guard() -> Result<(), String> {
    if AGENT_BUSY.compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed).is_err() {
        return Err("管家上一问/上一确认还没回来，先等它（或等它超时）".to_string());
    }
    Ok(())
}

/* ── Tauri 命令实现 ── */

/// 管家现状：Python 路径、运行锁是否在跑、最近的 journal 变更与 plans 清单（只读）。
pub fn agent_state() -> Result<Value, String> {
    let root = root()?;
    let py = find_python(&root).map(|p| p.to_string_lossy().to_string());
    let running = crate::live::run_lock(&root)
        .and_then(|lk| lk.get("alive").and_then(|v| v.as_bool()))
        .unwrap_or(false);

    // journal.jsonl 尾 12 条（每行一条 JSON：ts/op/path/old/new/backup…）
    let mut journal: Vec<Value> = Vec::new();
    let jp = root.join("state").join("agent").join("journal.jsonl");
    if let Ok(text) = std::fs::read_to_string(&jp) {
        let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
        let start = lines.len().saturating_sub(12);
        for l in &lines[start..] {
            if let Ok(v) = serde_json::from_str::<Value>(l) {
                // 不带 backup 绝对路径到前端（只留 op/path/old/new/ts…）
                let mut o = v.as_object().cloned().unwrap_or_default();
                o.remove("backup");
                journal.push(Value::Object(o));
            }
        }
    }
    // 计划目录：最近 10 份（文件名字典序=时间序）
    let mut plans: Vec<Value> = Vec::new();
    let pd = root.join("state").join("agent").join("plans");
    if let Ok(rd) = std::fs::read_dir(&pd) {
        let mut ids: Vec<String> = rd.flatten().filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            n.strip_suffix(".json").filter(|x| plan_id_ok(x)).map(|x| x.to_string())
        }).collect();
        ids.sort();
        ids.reverse();
        for id in ids.into_iter().take(10) {
            let p = pd.join(format!("{id}.json"));
            let (created, count, reply) = std::fs::read_to_string(&p).ok()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                .map(|v| (
                    v.get("created").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    v.get("items").and_then(|x| x.as_array()).map(|a| a.len()).unwrap_or(0),
                    v.get("reply").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                ))
                .unwrap_or_default();
            plans.push(json!({"id": id, "created": created, "items": count, "reply": reply}));
        }
    }
    let calls = {
        let cp = root.join("state").join("agent").join("calls.jsonl");
        let n = std::fs::read_to_string(&cp).map(|t| t.lines().filter(|l| !l.trim().is_empty()).count()).unwrap_or(0);
        let age = std::fs::metadata(&cp).ok().and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        json!({"calls": n, "mtime": age})
    };
    Ok(json!({
        "ok": true,
        "python": py,
        "running": running,
        "busy": AGENT_BUSY.load(Ordering::Relaxed),
        "journal": journal,
        "plans": plans,
        "calls": calls,
    }))
}

/// 第一击：问一句需求。回 {ok, why, reply, plan_id, created, items, exit, stderr}。
pub fn agent_plan(ask: String) -> Result<Value, String> {
    let text = ask.trim().to_string();
    if text.is_empty() { return Err("这句是空的，不递过去".to_string()); }
    if text.chars().count() > 1000 { return Err("一句话太长（≤1000 字）".to_string()); }
    let root = root()?;
    let py = find_python(&root).ok_or_else(|| {
        "没找到 Python 3：需求管家的引擎真身在 tools\\gdagent；先跑 setup.ps1 -WithPython，或在 settings.json 的 runtime.pythonExe 里指定 python.exe".to_string()
    })?;
    busy_guard()?;
    let res = (|| -> Result<Value, String> {
        let args: Vec<String> = vec!["-m".into(), "gdagent".into(), "agent-plan".into(), "--ask".into(), text.clone()];
        let (exit, out, err) = run_gdagent(&root, &py, &args, 150)?;
        let env = parse_envelope(&out).map_err(|e| format!("{e}（exit {exit}，stderr 末尾：{}）", tail(6, &err).join(" / ")))?;
        Ok(json!({
            "ok": env.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
            "why": env.get("why").and_then(|v| v.as_str()).unwrap_or(""),
            "reply": env.get("reply").and_then(|v| v.as_str()).unwrap_or(""),
            "plan_id": env.get("plan_id").and_then(|v| v.as_str()).unwrap_or(""),
            "created": env.get("created").and_then(|v| v.as_str()).unwrap_or(""),
            "items": env.get("items").cloned().unwrap_or(json!([])),
            "exit": exit,
            "stderr": tail(6, &err),
        }))
    })();
    AGENT_BUSY.store(false, Ordering::Release);
    res
}

/// 第二击：确认执行一份计划（会按计划里允许的步骤真跑；运行锁在位时拒）。
pub fn agent_run(plan_id: String) -> Result<Value, String> {
    let pid = plan_id.trim().to_string();
    if !plan_id_ok(&pid) {
        return Err(format!("计划代号形状不对（要 20260929-121530-ab12 这种）：{pid}"));
    }
    let root = root()?;
    if let Some(lk) = crate::live::run_lock(&root) {
        if lk.get("alive").and_then(|v| v.as_bool()).unwrap_or(false) {
            return Err(format!(
                "这一轮还在跑（pid {}）—— 现在确认会和它抢助手/端游，等本轮结束再来",
                lk.get("pid").and_then(|v| v.as_i64()).unwrap_or(0)
            ));
        }
    }
    let py = find_python(&root).ok_or_else(|| "没找到 Python 3（见设置里的 runtime.pythonExe 或装一份）".to_string())?;
    busy_guard()?;
    let res = (|| -> Result<Value, String> {
        let args: Vec<String> = vec!["-m".into(), "gdagent".into(), "agent-run".into(), "--plan".into(), pid.clone()];
        // 真跑一轮可能几十分钟：给 2400s 上限
        let (exit, out, err) = run_gdagent(&root, &py, &args, 2400)?;
        let env = parse_envelope(&out).map_err(|e| format!("{e}（exit {exit}，stderr 末尾：{}）", tail(6, &err).join(" / ")))?;
        Ok(json!({
            "ok": env.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
            "why": env.get("why").and_then(|v| v.as_str()).unwrap_or(""),
            "plan_id": env.get("plan_id").and_then(|v| v.as_str()).unwrap_or(pid.as_str()),
            "created": env.get("created").and_then(|v| v.as_str()).unwrap_or(""),
            "results": env.get("results").cloned().unwrap_or(json!([])),
            "exit": exit,
            "stderr": tail(6, &err),
        }))
    })();
    AGENT_BUSY.store(false, Ordering::Release);
    res
}

/// 回滚上次变更：agent-rollback（--dry 只看待回滚清单；不带则真回滚）。不走模型。
pub fn agent_rollback(dry: bool) -> Result<Value, String> {
    let root = root()?;
    let py = find_python(&root).ok_or_else(|| "没找到 Python 3（见设置里的 runtime.pythonExe 或装一份）".to_string())?;
    busy_guard()?;
    let res = (|| -> Result<Value, String> {
        let mut args: Vec<String> = vec!["-m".into(), "gdagent".into(), "agent-rollback".into()];
        if dry { args.push("--dry".into()); }
        let (exit, out, err) = run_gdagent(&root, &py, &args, 60)?;
        let env = parse_envelope(&out).map_err(|e| format!("{e}（exit {exit}，stderr 末尾：{}）", tail(6, &err).join(" / ")))?;
        Ok(json!({
            "ok": env.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
            "why": env.get("why").and_then(|v| v.as_str()).unwrap_or(""),
            "dry": dry,
            "ops": env.get("ops").cloned().unwrap_or(json!([])),
            "text": env.get("text").and_then(|v| v.as_str()).unwrap_or(""),
            "exit": exit,
        }))
    })();
    AGENT_BUSY.store(false, Ordering::Release);
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_id_shape_is_strict() {
        assert!(plan_id_ok("20260929-121530-ab12"));
        assert!(plan_id_ok("20261225-235959-0000"));
        assert!(!plan_id_ok("20260929-121530-AB12"), "大写十六进制不认");
        assert!(!plan_id_ok("20260929-121530-ab1"), "少一位");
        assert!(!plan_id_ok("20260929-121530-ab12 --x"));
        assert!(!plan_id_ok("../20260929-121530-ab12"));
        assert!(!plan_id_ok(""));
    }

    #[test]
    fn envelope_picks_last_json_object_line() {
        let out = vec![
            "人话日志".to_string(),
            r#"{"ok":true,"why":"","reply":"好","plan_id":"20260929-121530-ab12","items":[]}"#.to_string(),
        ];
        let v = parse_envelope(&out).unwrap();
        assert_eq!(v["ok"], json!(true));
        assert_eq!(v["plan_id"], json!("20260929-121530-ab12"));
        assert!(parse_envelope(&vec!["没有信封".to_string()]).is_err());
        assert!(parse_envelope(&vec!["[1,2]".to_string()]).is_err());
    }
}
