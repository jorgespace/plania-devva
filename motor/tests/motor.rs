// PLA-I3-6: the motor through its socket, with a fake engine (tests/fake-engine.sh) and a fake docker
// (tests/fake-docker.sh). Never a real claude, never a real container. Unix only: the Windows tree is not run here.
#![cfg(unix)]

use motor::json::{self, Json};
use motor::server::{serve, Config, Handle};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const SECRET: &str = "sk-plan-signin-value-never-written";

struct Env {
    dir: PathBuf,
    handle: Handle,
    engine: PathBuf,
}

fn setup(name: &str) -> Env {
    let dir = std::env::temp_dir().join(format!("pla-i3-6-motor-{}-{}", name, motor::server::random_hex(4)));
    fs::create_dir_all(&dir).unwrap();
    let engine = copy_exec("fake-engine.sh", &dir);
    let docker = copy_exec("fake-docker.sh", &dir);
    fs::create_dir_all(dir.join("docker")).unwrap();
    let handle = serve(Config { state_dir: dir.join("state"), port: 0, docker: docker.to_string_lossy().into() }, motor::tree::platform()).unwrap();
    Env { dir, handle, engine }
}

fn copy_exec(file: &str, dir: &Path) -> PathBuf {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join(file);
    let dst = dir.join(file);
    fs::copy(&src, &dst).unwrap();
    fs::set_permissions(&dst, fs::Permissions::from_mode(0o755)).unwrap();
    dst
}

/// A client as Node would hold one: a connection that can be dropped (a server restart) and opened again.
struct Client {
    w: TcpStream,
    r: BufReader<TcpStream>,
    token: String,
    next: u64,
}

impl Client {
    fn connect(env: &Env) -> Client {
        // Like the Node client: where and how come from the state dir's files, not from the test's handle.
        let info = json::parse(&fs::read_to_string(env.dir.join("state/motor.json")).unwrap()).unwrap();
        let token = fs::read_to_string(env.dir.join("state/motor.token")).unwrap().trim().to_string();
        assert_eq!(token, env.handle.token);
        let port = info.u64_at("port").unwrap();
        let w = TcpStream::connect(("127.0.0.1", port as u16)).unwrap();
        let r = BufReader::new(w.try_clone().unwrap());
        Client { w, r, token, next: 1 }
    }
    fn call(&mut self, op: &str, mut fields: Vec<(&str, Json)>) -> Json {
        let id = self.next;
        self.next += 1;
        fields.push(("id", json::n(id as f64)));
        fields.push(("op", json::s(op)));
        fields.push(("token", json::s(&self.token)));
        self.raw(&json::obj(fields).to_string())
    }
    fn raw(&mut self, line: &str) -> Json {
        self.w.write_all(format!("{}\n", line).as_bytes()).unwrap();
        let mut reply = String::new();
        self.r.read_line(&mut reply).unwrap();
        json::parse(reply.trim()).unwrap()
    }
}

fn start_fields<'a>(env: &Env, run_id: &'a str, mode: &str, extra_env: Vec<(&str, &str)>) -> Vec<(&'a str, Json)> {
    let mut e = vec![
        ("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin".to_string()),
        ("FAKE_MODE", mode.to_string()),
        ("FAKE_PID_FILE", env.dir.join(format!("{}.grandchild", run_id)).to_string_lossy().to_string()),
        ("CLAUDE_CODE_OAUTH_TOKEN", SECRET.to_string()),
    ];
    for (k, v) in extra_env {
        e.push((k, v.to_string()));
    }
    vec![
        ("run_id", json::s(run_id)),
        ("command", json::s(&env.engine.to_string_lossy())),
        ("args", Json::Arr(vec![json::s("-p"), json::s("prompt text with a token sk-in-args")])),
        ("cwd", json::s(&env.dir.to_string_lossy())),
        ("log_path", json::s(&log_of(env, run_id).to_string_lossy())),
        ("grace_ms", json::n(300)),
        ("env", Json::Obj(e.into_iter().map(|(k, v)| (k.to_string(), Json::Str(v))).collect())),
    ]
}

fn log_of(env: &Env, run_id: &str) -> PathBuf {
    env.dir.join("logs").join(format!("{}.log", run_id))
}

fn trace_of(env: &Env, run_id: &str) -> Vec<Json> {
    let text = fs::read_to_string(format!("{}.trace.jsonl", log_of(env, run_id).display())).unwrap();
    text.lines().map(|l| json::parse(l).expect("every trace line is JSON")).collect()
}

fn types(trace: &[Json]) -> Vec<String> {
    trace.iter().map(|e| e.str_at("type").unwrap().to_string()).collect()
}

fn wait_exited(c: &mut Client, run_id: &str, ms: u64) -> Json {
    let until = Instant::now() + Duration::from_millis(ms);
    loop {
        let r = c.call("status", vec![("run_id", json::s(run_id))]);
        let run = r.get("run").unwrap().clone();
        if run.str_at("state") == Some("exited") {
            return run;
        }
        assert!(Instant::now() < until, "run {} did not end: {}", run_id, run.to_string());
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn pid_alive(pid: u32) -> bool {
    // A zombie counts as gone: it holds no resources and only waits for its parent.
    match fs::read_to_string(format!("/proc/{}/stat", pid)) {
        Ok(stat) => !stat.rsplit(')').next().unwrap_or("").trim_start().starts_with('Z'),
        Err(_) => false,
    }
}

fn wait_gone(pid: u32) -> bool {
    let until = Instant::now() + Duration::from_secs(3);
    while Instant::now() < until {
        if !pid_alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

/// Nothing the motor wrote holds an environment value or the arguments' text.
fn assert_no_secret_written(env: &Env) {
    for dir in [env.dir.join("logs"), env.dir.join("state"), env.dir.join("docker")] {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for e in entries {
            let p = e.unwrap().path();
            let text = fs::read_to_string(&p).unwrap_or_default();
            assert!(!text.contains(SECRET), "{} holds the sign-in value", p.display());
            assert!(!text.contains("sk-in-args"), "{} holds the arguments' text", p.display());
        }
    }
}

#[test]
fn a_run_outlives_its_client_and_its_trace_is_complete() {
    let env = setup("restart");
    let mut a = Client::connect(&env);
    let hello = a.call("hello", vec![]);
    assert_eq!(hello.get("ok"), Some(&Json::Bool(true)));
    assert_eq!(hello.u64_at("protocol"), Some(motor::PROTOCOL));
    let mut f = start_fields(&env, "run-restart", "steady", vec![("FAKE_TURNS", "4"), ("FAKE_DELAY", "0.2")]);
    f.push(("budget", json::obj(vec![("turns", json::n(10)), ("time_ms", json::n(60_000)), ("plan_tokens", json::n(1_000_000))])));
    let started = a.call("start", f);
    assert_eq!(started.get("ok"), Some(&Json::Bool(true)), "{}", started.to_string());
    let pid = started.get("run").unwrap().u64_at("pid").unwrap();
    assert!(pid > 0);

    // The Node server goes away mid-run: its connection drops.
    std::thread::sleep(Duration::from_millis(250));
    drop(a);
    std::thread::sleep(Duration::from_millis(300));

    // A new server process connects again and finds the run still going.
    let mut b = Client::connect(&env);
    let listed = b.call("list", vec![]);
    let runs = listed.get("runs").unwrap().as_arr().unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].str_at("run_id"), Some("run-restart"));
    assert_eq!(runs[0].str_at("state"), Some("running"), "the run lives on after its client left");

    let run = wait_exited(&mut b, "run-restart", 10_000);
    assert_eq!(run.u64_at("code"), Some(0));
    assert_eq!(run.u64_at("turns"), Some(4), "a message repeated across events counts once");
    assert_eq!(run.u64_at("plan_tokens"), Some(600));

    let trace = trace_of(&env, "run-restart");
    let t = types(&trace);
    assert_eq!(t.first().map(String::as_str), Some("start"));
    assert_eq!(t.last().map(String::as_str), Some("stop"));
    assert_eq!(t.iter().filter(|x| *x == "tool_call").count(), 4);
    assert_eq!(t.iter().filter(|x| *x == "result").count(), 1);
    assert!(t.iter().filter(|x| *x == "stream").count() >= 13);
    let start = &trace[0];
    assert_eq!(start.u64_at("args_count"), Some(2));
    let names: Vec<&str> = start.get("env_names").unwrap().as_arr().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    assert!(names.contains(&"CLAUDE_CODE_OAUTH_TOKEN"), "names are traced");
    let stop = trace.last().unwrap();
    assert_eq!(stop.u64_at("code"), Some(0));
    assert_eq!(stop.get("stopped_by"), Some(&Json::Null));
    for e in &trace {
        assert!(e.u64_at("t").is_some(), "every line carries its time");
    }

    // The log holds the whole stream (stdout and stderr), and the exit file is the wrapper's shape.
    let log = fs::read_to_string(log_of(&env, "run-restart")).unwrap();
    assert!(log.contains("\"subtype\":\"init\""));
    assert!(log.contains("\"type\":\"result\""));
    assert!(log.contains("a line on stderr"));
    let exit = json::parse(&fs::read_to_string(format!("{}.exit.json", log_of(&env, "run-restart").display())).unwrap()).unwrap();
    assert_eq!(exit.str_at("run_id"), Some("run-restart"));
    assert_eq!(exit.u64_at("code"), Some(0));
    assert!(exit.str_at("ended_at").unwrap().ends_with('Z'));
    assert_no_secret_written(&env);
}

#[test]
fn a_turn_budget_overrun_stops_the_run_and_its_tree() {
    let env = setup("turns");
    let mut c = Client::connect(&env);
    let mut f = start_fields(&env, "run-turns", "spawn-child", vec![("FAKE_DELAY", "0.05")]);
    f.push(("budget", json::obj(vec![("turns", json::n(2))])));
    let started = c.call("start", f);
    let pid = started.get("run").unwrap().u64_at("pid").unwrap() as u32;
    let run = wait_exited(&mut c, "run-turns", 10_000);
    assert_eq!(run.str_at("stopped_by"), Some("budget:turns"));
    assert_eq!(run.str_at("signal"), Some("SIGINT"), "asked first, and the fake engine stops when asked");

    let trace = trace_of(&env, "run-turns");
    let budget = trace.iter().find(|e| e.str_at("type") == Some("budget")).expect("a budget line");
    assert_eq!(budget.str_at("budget"), Some("turns"));
    assert_eq!(budget.u64_at("limit"), Some(2));
    assert_eq!(budget.u64_at("used"), Some(3));
    let t = types(&trace);
    let at_budget = t.iter().position(|x| x == "budget").unwrap();
    assert_eq!(t[at_budget + 1], "stop_requested");
    assert_eq!(t.last().map(String::as_str), Some("stop"));

    let grandchild: u32 = fs::read_to_string(env.dir.join("run-turns.grandchild")).unwrap().trim().parse().unwrap();
    assert!(wait_gone(pid), "the run's process is gone");
    assert!(wait_gone(grandchild), "the process it left behind is gone too");
    assert!(!env.handle.motor.tree().alive(pid), "no process of the group is left");
    assert_no_secret_written(&env);
}

#[test]
fn a_time_budget_escalates_to_kill_when_asking_is_ignored() {
    let env = setup("time");
    let mut c = Client::connect(&env);
    let mut f = start_fields(&env, "run-time", "ignore-signals", vec![]);
    f.push(("budget", json::obj(vec![("time_ms", json::n(400))])));
    let started = c.call("start", f);
    let pid = started.get("run").unwrap().u64_at("pid").unwrap() as u32;
    let run = wait_exited(&mut c, "run-time", 10_000);
    assert_eq!(run.str_at("stopped_by"), Some("budget:time"));
    assert_eq!(run.str_at("signal"), Some("SIGKILL"), "SIGINT and SIGTERM were ignored");
    let grandchild: u32 = fs::read_to_string(env.dir.join("run-time.grandchild")).unwrap().trim().parse().unwrap();
    assert!(wait_gone(pid));
    assert!(wait_gone(grandchild));
    let trace = trace_of(&env, "run-time");
    let budget = trace.iter().find(|e| e.str_at("type") == Some("budget")).unwrap();
    assert_eq!(budget.str_at("budget"), Some("time"));
}

#[test]
fn a_plan_budget_overrun_stops_the_run() {
    let env = setup("plan");
    let mut c = Client::connect(&env);
    let mut f = start_fields(&env, "run-plan", "spawn-child", vec![("FAKE_DELAY", "0.05")]);
    f.push(("budget", json::obj(vec![("plan_tokens", json::n(320))])));
    c.call("start", f);
    let run = wait_exited(&mut c, "run-plan", 10_000);
    assert_eq!(run.str_at("stopped_by"), Some("budget:plan"));
    assert!(run.u64_at("plan_tokens").unwrap() > 320);
    let grandchild: u32 = fs::read_to_string(env.dir.join("run-plan.grandchild")).unwrap().trim().parse().unwrap();
    assert!(wait_gone(grandchild));
}

#[test]
fn a_container_run_over_budget_leaves_no_container_and_no_value_on_its_command_line() {
    let env = setup("container");
    let mut c = Client::connect(&env);
    let mut f = start_fields(&env, "run-box", "spawn-child", vec![("FAKE_DELAY", "0.05")]);
    f.push(("budget", json::obj(vec![("turns", json::n(1))])));
    f.push(("container", json::obj(vec![("image", json::s("pla-i3-6-fake:latest")), ("name", json::s("pla-i3-6-run-box")), ("workdir", json::s("/work"))])));
    let started = c.call("start", f);
    assert_eq!(started.get("ok"), Some(&Json::Bool(true)), "{}", started.to_string());
    std::thread::sleep(Duration::from_millis(30));
    let run = wait_exited(&mut c, "run-box", 10_000);
    assert_eq!(run.str_at("stopped_by"), Some("budget:turns"));
    assert_eq!(run.str_at("container"), Some("pla-i3-6-run-box"));

    let leftovers: Vec<String> = fs::read_dir(env.dir.join("docker")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).filter(|n| n.starts_with("container-")).collect();
    assert!(leftovers.is_empty(), "containers left: {:?}", leftovers);
    let calls = fs::read_to_string(env.dir.join("docker/calls.log")).unwrap();
    assert!(calls.lines().any(|l| l.starts_with("run --rm --init --name pla-i3-6-run-box --label plania.run=run-box -w /work")), "{}", calls);
    assert!(calls.contains("-e CLAUDE_CODE_OAUTH_TOKEN"), "names go to docker, values stay in its environment");
    assert!(calls.contains("kill --signal INT pla-i3-6-run-box"), "the container is asked first");
    assert!(calls.contains("rm -f pla-i3-6-run-box"), "and always removed");
    let grandchild: u32 = fs::read_to_string(env.dir.join("run-box.grandchild")).unwrap().trim().parse().unwrap();
    assert!(wait_gone(grandchild));
    // calls.log has the arguments' text by design of the fake (it logs $*), so only the sign-in value is checked there.
    assert!(!calls.contains(SECRET));
    let trace = fs::read_to_string(format!("{}.trace.jsonl", log_of(&env, "run-box").display())).unwrap();
    assert!(!trace.contains(SECRET) && !trace.contains("sk-in-args"));
}

// PLA-I3-7 check 5: a container stopped from outside the motor (docker stop) ends the run as stopped, not failed: the
// exit file says stopped_by "container", which Plania reads as a stop. The sign-in value is written nowhere.
#[test]
fn a_container_stopped_from_outside_ends_as_stopped() {
    let env = setup("outside");
    let mut c = Client::connect(&env);
    let mut f = start_fields(&env, "run-held", "spawn-child", vec![("FAKE_DELAY", "0.05")]);
    f.push(("container", json::obj(vec![("image", json::s("pla-i3-7-fake:latest")), ("name", json::s("pla-i3-7-run-held")), ("workdir", json::s("/work"))])));
    let started = c.call("start", f);
    assert_eq!(started.get("ok"), Some(&Json::Bool(true)), "{}", started.to_string());
    let record = env.dir.join("docker/container-pla-i3-7-run-held");
    let until = Instant::now() + Duration::from_secs(3);
    while !record.exists() {
        assert!(Instant::now() < until, "the container never started");
        std::thread::sleep(Duration::from_millis(20));
    }
    std::thread::sleep(Duration::from_millis(150));
    let st = std::process::Command::new(env.dir.join("fake-docker.sh")).args(["stop", "pla-i3-7-run-held"]).status().unwrap();
    assert!(st.success());
    let run = wait_exited(&mut c, "run-held", 10_000);
    assert_eq!(run.str_at("stopped_by"), Some("container"), "{}", run.to_string());
    assert_eq!(run.u64_at("code"), Some(143), "the docker client's status after a TERM");
    let exit = json::parse(&fs::read_to_string(format!("{}.exit.json", log_of(&env, "run-held").display())).unwrap()).unwrap();
    assert_eq!(exit.str_at("stopped_by"), Some("container"));
    let trace = trace_of(&env, "run-held");
    let stop = trace.iter().find(|e| e.str_at("type") == Some("stop")).unwrap();
    assert_eq!(stop.str_at("stopped_by"), Some("container"));
    assert!(!types(&trace).contains(&"stop_requested".to_string()), "the motor did not ask it to stop");
    let calls = fs::read_to_string(env.dir.join("docker/calls.log")).unwrap();
    assert!(calls.contains("rm -f pla-i3-7-run-held"), "still removed");
    assert!(!calls.contains(SECRET));
    let grandchild: u32 = fs::read_to_string(env.dir.join("run-held.grandchild")).unwrap().trim().parse().unwrap();
    assert!(wait_gone(grandchild));
    // calls.log has the arguments' text by design of the fake, so only the sign-in value is checked there (above).
    for p in [log_of(&env, "run-held"), PathBuf::from(format!("{}.trace.jsonl", log_of(&env, "run-held").display())), PathBuf::from(format!("{}.exit.json", log_of(&env, "run-held").display()))] {
        let text = fs::read_to_string(&p).unwrap();
        assert!(!text.contains(SECRET), "{} holds the sign-in value", p.display());
    }
}

// PLA-I3-7: a run outside a container that ends on a TERM from someone else is not a container stop: it keeps no
// stopped_by, as before.
#[test]
fn a_plain_run_killed_from_outside_keeps_no_stop_reason() {
    let env = setup("plainterm");
    let mut c = Client::connect(&env);
    let started = c.call("start", start_fields(&env, "run-plain", "spawn-child", vec![]));
    let pid = started.get("run").unwrap().u64_at("pid").unwrap();
    std::thread::sleep(Duration::from_millis(200));
    let st = std::process::Command::new("sh").args(["-c", &format!("kill -TERM {}", pid)]).status().unwrap();
    assert!(st.success());
    let run = wait_exited(&mut c, "run-plain", 10_000);
    assert_eq!(run.get("stopped_by"), Some(&Json::Null), "{}", run.to_string());
}

#[test]
fn messages_go_into_a_live_run_and_only_their_size_is_traced() {
    let env = setup("send");
    let mut c = Client::connect(&env);
    let mut f = start_fields(&env, "run-send", "echo-stdin", vec![]);
    f.push(("stdin", Json::Bool(true)));
    c.call("start", f);
    let msg = r#"{"type":"user","message":{"role":"user","content":"private words for the run"}}"#;
    for _ in 0..2 {
        let r = c.call("send", vec![("run_id", json::s("run-send")), ("line", json::s(msg))]);
        assert_eq!(r.get("ok"), Some(&Json::Bool(true)), "{}", r.to_string());
    }
    std::thread::sleep(Duration::from_millis(200));
    let r = c.call("close_input", vec![("run_id", json::s("run-send"))]);
    assert_eq!(r.get("ok"), Some(&Json::Bool(true)));
    let run = wait_exited(&mut c, "run-send", 10_000);
    assert_eq!(run.u64_at("code"), Some(0));
    assert_eq!(run.u64_at("turns"), Some(2));
    let trace = trace_of(&env, "run-send");
    let inputs: Vec<&Json> = trace.iter().filter(|e| e.str_at("type") == Some("input")).collect();
    assert_eq!(inputs.len(), 2);
    assert_eq!(inputs[0].u64_at("bytes"), Some(msg.len() as u64 + 1));
    let text = fs::read_to_string(format!("{}.trace.jsonl", log_of(&env, "run-send").display())).unwrap();
    assert!(!text.contains("private words"));
    let after = c.call("send", vec![("run_id", json::s("run-send")), ("line", json::s(msg))]);
    assert_eq!(after.get("error").unwrap().str_at("code"), Some("RUN_NOT_RUNNING"));
}

#[test]
fn a_stop_asks_first_and_the_reason_is_kept() {
    let env = setup("stop");
    let mut c = Client::connect(&env);
    c.call("start", start_fields(&env, "run-stop", "spawn-child", vec![]));
    std::thread::sleep(Duration::from_millis(200));
    let r = c.call("stop", vec![("run_id", json::s("run-stop")), ("reason", json::s("owner"))]);
    assert_eq!(r.get("run").unwrap().str_at("state"), Some("stopping"));
    let run = wait_exited(&mut c, "run-stop", 10_000);
    assert_eq!(run.str_at("stopped_by"), Some("owner"));
    assert_eq!(run.str_at("signal"), Some("SIGINT"));
    let exit = json::parse(&fs::read_to_string(format!("{}.exit.json", log_of(&env, "run-stop").display())).unwrap()).unwrap();
    assert_eq!(exit.str_at("stopped_by"), Some("owner"));
    assert_eq!(exit.str_at("signal"), Some("SIGINT"));
}

#[test]
fn the_protocol_refuses_what_it_should() {
    let env = setup("protocol");
    let mut c = Client::connect(&env);
    let bad = c.raw(r#"{"id":1,"op":"hello","token":"wrong"}"#);
    assert_eq!(bad.get("error").unwrap().str_at("code"), Some("UNAUTHORIZED"));
    assert_eq!(c.raw("not json").get("error").unwrap().str_at("code"), Some("BAD_REQUEST"));
    assert_eq!(c.call("dance", vec![]).get("error").unwrap().str_at("code"), Some("UNKNOWN_OP"));
    assert_eq!(c.call("status", vec![("run_id", json::s("nope"))]).get("error").unwrap().str_at("code"), Some("RUN_NOT_FOUND"));
    let mut f = start_fields(&env, "bad id!", "steady", vec![]);
    f.retain(|(k, _)| *k != "run_id");
    f.push(("run_id", json::s("bad id!")));
    assert_eq!(c.call("start", f).get("error").unwrap().str_at("code"), Some("BAD_RUN_ID"));
    let mut f = start_fields(&env, "rel", "steady", vec![]);
    f.retain(|(k, _)| *k != "log_path");
    f.push(("log_path", json::s("relative.log")));
    assert_eq!(c.call("start", f).get("error").unwrap().str_at("code"), Some("BAD_REQUEST"));

    c.call("start", start_fields(&env, "run-twice", "spawn-child", vec![]));
    let again = c.call("start", start_fields(&env, "run-twice", "spawn-child", vec![]));
    assert_eq!(again.get("error").unwrap().str_at("code"), Some("RUN_EXISTS"));
    let nostdin = c.call("send", vec![("run_id", json::s("run-twice")), ("line", json::s("{}"))]);
    assert_eq!(nostdin.get("error").unwrap().str_at("code"), Some("NO_STDIN"));
    c.call("stop", vec![("run_id", json::s("run-twice"))]);
    wait_exited(&mut c, "run-twice", 10_000);

    let mut f = start_fields(&env, "run-missing", "steady", vec![]);
    f.retain(|(k, _)| *k != "command");
    f.push(("command", json::s("/no/such/engine")));
    let failed = c.call("start", f);
    assert_eq!(failed.get("error").unwrap().str_at("code"), Some("SPAWN_FAILED"));
    let exit = json::parse(&fs::read_to_string(format!("{}.exit.json", log_of(&env, "run-missing").display())).unwrap()).unwrap();
    assert_eq!(exit.get("code"), Some(&Json::Null));
    assert!(exit.str_at("error").is_some(), "Node's follow() ends a failed start from its exit file");
}
