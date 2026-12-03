// PLA-I3-6: one supervised run, and the table of runs.
//
// Files, next to the log path Node chooses (outside every repo):
//   <log>              the run's stdout and stderr as they came (Node tails it, as it tails the wrapper's log)
//   <log>.exit.json    {run_id, code, signal, stopped_by, ended_at}, written atomically when the run is over; the
//                      same file wrapper.mjs writes, so Node's follow() reads either
//   <log>.trace.jsonl  the trace: one JSON object per line with `t` (ms since the epoch) and `type`:
//                      start, stream, tool_call, result, input, budget, stop_requested, stop
// Never written anywhere: environment values, the arguments' text, tool inputs, input lines. A sign-in value passed
// to a run stays in memory and in the run's own environment.
use crate::container::{self, ContainerSpec};
use crate::json::{self, n, obj, opt_n, s, Json};
use crate::time::{iso, now_ms};
use crate::tree::ProcessTree;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Budget {
    /// Assistant turns (distinct assistant messages in the stream). The run stops when it starts one more.
    pub turns: Option<u64>,
    /// Wall-clock time from the start.
    pub time_ms: Option<u64>,
    /// Plan use: input + output + cache tokens of the run's assistant messages, as the stream reports them.
    pub plan_tokens: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct StartSpec {
    pub run_id: String,
    pub command: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub log_path: PathBuf,
    pub grace_ms: u64,
    pub budget: Budget,
    /// Keep the run's stdin open for `send` (claude's --input-format stream-json).
    pub stdin: bool,
    pub container: Option<ContainerSpec>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum State {
    Running,
    Stopping,
    Exited,
}

impl State {
    pub fn as_str(&self) -> &'static str {
        match self {
            State::Running => "running",
            State::Stopping => "stopping",
            State::Exited => "exited",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Exit {
    pub code: Option<i32>,
    pub signal: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RunInfo {
    pub run_id: String,
    pub pid: u32,
    pub started_ms: u64,
    pub state: State,
    pub exit: Option<Exit>,
    pub stopped_by: Option<String>,
    pub turns: u64,
    pub plan_tokens: u64,
    pub log_path: PathBuf,
    pub container: Option<String>,
}

impl RunInfo {
    pub fn to_json(&self) -> Json {
        obj(vec![
            ("run_id", s(&self.run_id)),
            ("pid", n(self.pid)),
            ("state", s(self.state.as_str())),
            ("started_at", s(&iso(self.started_ms))),
            ("code", self.exit.as_ref().and_then(|e| e.code).map(|c| n(c)).unwrap_or(Json::Null)),
            ("signal", self.exit.as_ref().and_then(|e| e.signal.clone()).map(Json::Str).unwrap_or(Json::Null)),
            ("stopped_by", self.stopped_by.clone().map(Json::Str).unwrap_or(Json::Null)),
            ("turns", n(self.turns as f64)),
            ("plan_tokens", n(self.plan_tokens as f64)),
            ("log_path", s(&self.log_path.to_string_lossy())),
            ("container", self.container.clone().map(Json::Str).unwrap_or(Json::Null)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum MotorError {
    BadRunId,
    RunExists,
    RunNotFound,
    RunNotRunning,
    NoStdin,
    SpawnFailed(String),
    Io(String),
}

impl MotorError {
    pub fn code(&self) -> &'static str {
        match self {
            MotorError::BadRunId => "BAD_RUN_ID",
            MotorError::RunExists => "RUN_EXISTS",
            MotorError::RunNotFound => "RUN_NOT_FOUND",
            MotorError::RunNotRunning => "RUN_NOT_RUNNING",
            MotorError::NoStdin => "NO_STDIN",
            MotorError::SpawnFailed(_) => "SPAWN_FAILED",
            MotorError::Io(_) => "IO_ERROR",
        }
    }
    pub fn message(&self) -> String {
        match self {
            MotorError::SpawnFailed(m) | MotorError::Io(m) => m.clone(),
            other => other.code().to_lowercase().replace('_', " "),
        }
    }
}

pub fn valid_run_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn exit_path_of(log: &Path) -> PathBuf {
    PathBuf::from(format!("{}.exit.json", log.to_string_lossy()))
}
pub fn trace_path_of(log: &Path) -> PathBuf {
    PathBuf::from(format!("{}.trace.jsonl", log.to_string_lossy()))
}

struct Counters {
    // message id -> its latest token total; a message's usage can repeat across the events of one message.
    messages: BTreeMap<String, u64>,
    tools: HashSet<String>,
    anonymous_turns: u64,
}

struct Run {
    info: Mutex<RunInfo>,
    done: Condvar,
    stdin: Mutex<Option<ChildStdin>>,
    trace: Mutex<File>,
    log: Mutex<File>,
    counters: Mutex<Counters>,
    budget: Budget,
    grace_ms: u64,
    container: Option<ContainerSpec>,
}

impl Run {
    fn trace(&self, kind: &str, mut fields: Vec<(&str, Json)>) {
        fields.push(("t", n(now_ms() as f64)));
        fields.push(("type", s(kind)));
        let line = obj(fields).to_string();
        if let Ok(mut f) = self.trace.lock() {
            let _ = f.write_all(line.as_bytes());
            let _ = f.write_all(b"\n");
            let _ = f.flush();
        }
    }
    fn state(&self) -> State {
        self.info.lock().unwrap().state.clone()
    }
}

pub struct Motor {
    runs: Mutex<HashMap<String, Arc<Run>>>,
    tree: Arc<dyn ProcessTree>,
    docker: String,
}

impl Motor {
    pub fn new(tree: Box<dyn ProcessTree>, docker: String) -> Arc<Motor> {
        Arc::new(Motor { runs: Mutex::new(HashMap::new()), tree: Arc::from(tree), docker })
    }

    pub fn start(self: &Arc<Self>, spec: StartSpec) -> Result<RunInfo, MotorError> {
        if !valid_run_id(&spec.run_id) {
            return Err(MotorError::BadRunId);
        }
        let mut runs = self.runs.lock().unwrap();
        if let Some(r) = runs.get(&spec.run_id) {
            if r.state() != State::Exited {
                return Err(MotorError::RunExists);
            }
        }
        if let Some(dir) = spec.log_path.parent() {
            fs::create_dir_all(dir).map_err(|e| MotorError::Io(format!("log dir: {}", e)))?;
        }
        let exit_path = exit_path_of(&spec.log_path);
        let _ = fs::remove_file(&exit_path);
        let log = open_private(&spec.log_path)?;
        let trace = open_private(&trace_path_of(&spec.log_path))?;

        let env_names: Vec<String> = spec.env.iter().map(|(k, _)| k.clone()).collect();
        let mut cmd = match &spec.container {
            Some(c) => {
                let mut cmd = Command::new(&self.docker);
                cmd.args(c.run_args(&spec.run_id, &env_names, spec.stdin, &spec.command, &spec.args));
                cmd
            }
            None => {
                let mut cmd = Command::new(&spec.command);
                cmd.args(&spec.args);
                cmd
            }
        };
        cmd.current_dir(&spec.cwd);
        cmd.env_clear();
        cmd.envs(spec.env.iter().map(|(k, v)| (k.as_str(), v.as_str())));
        cmd.stdin(if spec.stdin { Stdio::piped() } else { Stdio::null() });
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        self.tree.configure(&mut cmd);

        let started_ms = now_ms();
        let budget_json = obj(vec![("turns", opt_n(spec.budget.turns)), ("time_ms", opt_n(spec.budget.time_ms)), ("plan_tokens", opt_n(spec.budget.plan_tokens))]);
        let command_name = Path::new(&spec.command).file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default();
        let mut child: Child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let msg = format!("{}: {}", command_name, e);
                let run = make_run(&spec, 0, started_ms, log, trace);
                run.trace("start_failed", vec![("run_id", s(&spec.run_id)), ("error", s(&msg))]);
                write_exit(&exit_path, &spec.run_id, &Exit { code: None, signal: None }, None, Some(&msg));
                return Err(MotorError::SpawnFailed(msg));
            }
        };
        let pid = child.id();
        let run = make_run(&spec, pid, started_ms, log, trace);
        *run.stdin.lock().unwrap() = child.stdin.take();
        run.trace(
            "start",
            vec![
                ("run_id", s(&spec.run_id)),
                ("pid", n(pid)),
                ("command", s(&command_name)),
                ("args_count", n(spec.args.len() as f64)),
                ("cwd", s(&spec.cwd.to_string_lossy())),
                ("env_names", Json::Arr(env_names.iter().map(|x| s(x)).collect())),
                ("budget", budget_json),
                ("stdin", Json::Bool(spec.stdin)),
                ("container", spec.container.as_ref().map(|c| obj(vec![("name", s(&c.name)), ("image", s(&c.image))])).unwrap_or(Json::Null)),
            ],
        );
        runs.insert(spec.run_id.clone(), run.clone());
        drop(runs);

        let out = child.stdout.take().expect("piped stdout");
        let err = child.stderr.take().expect("piped stderr");
        let me = self.clone();
        let r1 = run.clone();
        let reader_out = thread::spawn(move || read_stdout(&me, &r1, out));
        let r2 = run.clone();
        let reader_err = thread::spawn(move || copy_stderr(&r2, err));

        if let Some(limit) = spec.budget.time_ms {
            let me = self.clone();
            let r = run.clone();
            thread::spawn(move || {
                let info = r.info.lock().unwrap();
                let deadline = Duration::from_millis(limit);
                let (info, timeout) = r.done.wait_timeout_while(info, deadline, |i| i.state != State::Exited).unwrap();
                drop(info);
                if timeout.timed_out() {
                    me.over_budget(&r, "time", limit, now_ms().saturating_sub(started_ms));
                }
            });
        }

        let me = self.clone();
        let r = run.clone();
        thread::spawn(move || {
            let status = child.wait();
            // The leader is gone: whatever it left in its tree goes with it, and so does its container.
            me.tree.kill(pid);
            if let Some(c) = &r.container {
                container::remove(&me.docker, &c.name);
            }
            let _ = reader_out.join();
            let _ = reader_err.join();
            let exit = match status {
                Ok(st) => exit_of(&st),
                Err(_) => Exit { code: None, signal: None },
            };
            *r.stdin.lock().unwrap() = None;
            let (stopped_by, turns, plan_tokens) = {
                let mut i = r.info.lock().unwrap();
                // PLA-I3-7: nobody here asked it to stop, yet the container ended as a stop ends it: it was stopped
                // from outside (docker stop). The run reads as stopped, not failed.
                if i.stopped_by.is_none() && r.container.is_some() && container::stopped_from_outside(exit.code, exit.signal.as_deref()) {
                    i.stopped_by = Some(container::STOPPED_FROM_OUTSIDE.to_string());
                }
                (i.stopped_by.clone(), i.turns, i.plan_tokens)
            };
            r.trace(
                "stop",
                vec![
                    ("code", exit.code.map(|c| n(c)).unwrap_or(Json::Null)),
                    ("signal", exit.signal.clone().map(Json::Str).unwrap_or(Json::Null)),
                    ("stopped_by", stopped_by.clone().map(Json::Str).unwrap_or(Json::Null)),
                    ("turns", n(turns as f64)),
                    ("plan_tokens", n(plan_tokens as f64)),
                    ("duration_ms", n(now_ms().saturating_sub(started_ms) as f64)),
                ],
            );
            if let Ok(mut l) = r.log.lock() {
                let _ = l.flush();
            }
            write_exit(&exit_path, &r.info.lock().unwrap().run_id.clone(), &exit, stopped_by.as_deref(), None);
            let mut info = r.info.lock().unwrap();
            info.exit = Some(exit);
            info.state = State::Exited;
            r.done.notify_all();
        });

        let info = run.info.lock().unwrap().clone();
        Ok(info)
    }

    pub fn status(&self, run_id: &str) -> Result<RunInfo, MotorError> {
        let runs = self.runs.lock().unwrap();
        runs.get(run_id).map(|r| r.info.lock().unwrap().clone()).ok_or(MotorError::RunNotFound)
    }

    pub fn list(&self) -> Vec<RunInfo> {
        let runs = self.runs.lock().unwrap();
        let mut out: Vec<RunInfo> = runs.values().map(|r| r.info.lock().unwrap().clone()).collect();
        out.sort_by_key(|i| i.started_ms);
        out
    }

    fn get(&self, run_id: &str) -> Result<Arc<Run>, MotorError> {
        self.runs.lock().unwrap().get(run_id).cloned().ok_or(MotorError::RunNotFound)
    }

    /// Write one line to the run's stdin (a stream-json user message for claude). Only its size is traced.
    pub fn send(&self, run_id: &str, line: &str) -> Result<(), MotorError> {
        let run = self.get(run_id)?;
        if run.state() != State::Running {
            return Err(MotorError::RunNotRunning);
        }
        let mut guard = run.stdin.lock().unwrap();
        let stdin = guard.as_mut().ok_or(MotorError::NoStdin)?;
        let mut bytes = line.trim_end_matches(['\r', '\n']).as_bytes().to_vec();
        bytes.push(b'\n');
        stdin.write_all(&bytes).and_then(|_| stdin.flush()).map_err(|e| MotorError::Io(format!("stdin: {}", e)))?;
        drop(guard);
        run.trace("input", vec![("bytes", n(bytes.len() as f64))]);
        Ok(())
    }

    /// Close the run's stdin (claude ends after its last turn once its input is closed).
    pub fn close_input(&self, run_id: &str) -> Result<(), MotorError> {
        let run = self.get(run_id)?;
        let had = run.stdin.lock().unwrap().take().is_some();
        if !had {
            return Err(MotorError::NoStdin);
        }
        run.trace("input_closed", vec![]);
        Ok(())
    }

    /// Stop cleanly: ask (SIGINT, and the container's main process), then after grace_ms terminate, then after another
    /// grace_ms kill the tree and remove the container. Returns at once; the run's `stop` trace line comes when it ends.
    pub fn stop(self: &Arc<Self>, run_id: &str, reason: &str) -> Result<RunInfo, MotorError> {
        let run = self.get(run_id)?;
        self.stop_run(&run, reason);
        let info = run.info.lock().unwrap().clone();
        Ok(info)
    }

    fn stop_run(self: &Arc<Self>, run: &Arc<Run>, reason: &str) {
        let pid = {
            let mut info = run.info.lock().unwrap();
            if info.state != State::Running {
                return;
            }
            info.state = State::Stopping;
            info.stopped_by = Some(reason.to_string());
            info.pid
        };
        run.trace("stop_requested", vec![("reason", s(reason))]);
        let me = self.clone();
        let r = run.clone();
        thread::spawn(move || {
            me.tree.ask(pid);
            if let Some(c) = &r.container {
                container::ask(&me.docker, &c.name);
            }
            if wait_exited(&r, r.grace_ms) {
                return;
            }
            me.tree.terminate(pid);
            if wait_exited(&r, r.grace_ms) {
                return;
            }
            me.tree.kill(pid);
            if let Some(c) = &r.container {
                container::remove(&me.docker, &c.name);
            }
        });
    }

    fn over_budget(self: &Arc<Self>, run: &Arc<Run>, kind: &str, limit: u64, used: u64) {
        if run.state() != State::Running {
            return;
        }
        run.trace("budget", vec![("budget", s(kind)), ("limit", n(limit as f64)), ("used", n(used as f64))]);
        self.stop_run(run, &format!("budget:{}", kind));
    }

    /// Wait until the run has exited (tests and shutdown). True if it did within timeout_ms.
    pub fn wait(&self, run_id: &str, timeout_ms: u64) -> bool {
        match self.get(run_id) {
            Ok(r) => wait_exited(&r, timeout_ms),
            Err(_) => false,
        }
    }

    pub fn tree(&self) -> Arc<dyn ProcessTree> {
        self.tree.clone()
    }

    /// Account one stream-json line of claude's output: trace it, count turns and plan, enforce the budget.
    fn on_line(self: &Arc<Self>, run: &Arc<Run>, line: &str) {
        let v = match json::parse(line) {
            Ok(v) => v,
            Err(_) => return,
        };
        let kind = v.str_at("type").unwrap_or("").to_string();
        if kind.is_empty() {
            return;
        }
        let mut fields = vec![("event", s(&kind))];
        if let Some(sub) = v.str_at("subtype") {
            fields.push(("subtype", s(sub)));
        }
        run.trace("stream", fields);

        let mut over: Option<(&str, u64, u64)> = None;
        if kind == "assistant" {
            let msg = v.get("message");
            let usage = msg.and_then(|m| m.get("usage")).map(tokens_of).unwrap_or(0);
            let mut tools: Vec<(String, String)> = vec![];
            let (turns, plan) = {
                let mut c = run.counters.lock().unwrap();
                match msg.and_then(|m| m.str_at("id")) {
                    Some(id) => {
                        let e = c.messages.entry(id.to_string()).or_insert(0);
                        if usage > *e {
                            *e = usage;
                        }
                    }
                    None => c.anonymous_turns += 1,
                }
                if let Some(Json::Arr(content)) = msg.and_then(|m| m.get("content")) {
                    for item in content {
                        if item.str_at("type") == Some("tool_use") {
                            let id = item.str_at("id").unwrap_or("").to_string();
                            if id.is_empty() || c.tools.insert(id.clone()) {
                                tools.push((item.str_at("name").unwrap_or("").to_string(), id));
                            }
                        }
                    }
                }
                (c.messages.len() as u64 + c.anonymous_turns, c.messages.values().sum::<u64>())
            };
            for (name, id) in tools {
                run.trace("tool_call", vec![("name", s(&name)), ("id", s(&id))]);
            }
            {
                let mut info = run.info.lock().unwrap();
                info.turns = turns;
                info.plan_tokens = plan;
            }
            if let Some(max) = run.budget.turns {
                if turns > max {
                    over = Some(("turns", max, turns));
                }
            }
            if over.is_none() {
                if let Some(max) = run.budget.plan_tokens {
                    if plan > max {
                        over = Some(("plan", max, plan));
                    }
                }
            }
        } else if kind == "result" {
            run.trace(
                "result",
                vec![
                    ("subtype", v.get("subtype").cloned().unwrap_or(Json::Null)),
                    ("num_turns", v.get("num_turns").cloned().unwrap_or(Json::Null)),
                    ("is_error", v.get("is_error").cloned().unwrap_or(Json::Null)),
                ],
            );
        }
        if let Some((k, limit, used)) = over {
            self.over_budget(run, k, limit, used);
        }
    }
}

fn tokens_of(u: &Json) -> u64 {
    ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().map(|k| u.u64_at(k).unwrap_or(0)).sum()
}

fn make_run(spec: &StartSpec, pid: u32, started_ms: u64, log: File, trace: File) -> Arc<Run> {
    Arc::new(Run {
        info: Mutex::new(RunInfo {
            run_id: spec.run_id.clone(),
            pid,
            started_ms,
            state: if pid == 0 { State::Exited } else { State::Running },
            exit: None,
            stopped_by: None,
            turns: 0,
            plan_tokens: 0,
            log_path: spec.log_path.clone(),
            container: spec.container.as_ref().map(|c| c.name.clone()),
        }),
        done: Condvar::new(),
        stdin: Mutex::new(None),
        trace: Mutex::new(trace),
        log: Mutex::new(log),
        counters: Mutex::new(Counters { messages: BTreeMap::new(), tools: HashSet::new(), anonymous_turns: 0 }),
        budget: spec.budget.clone(),
        grace_ms: spec.grace_ms,
        container: spec.container.clone(),
    })
}

fn wait_exited(run: &Arc<Run>, timeout_ms: u64) -> bool {
    let info = run.info.lock().unwrap();
    let (info, _) = run.done.wait_timeout_while(info, Duration::from_millis(timeout_ms), |i| i.state != State::Exited).unwrap();
    info.state == State::Exited
}

fn read_stdout(motor: &Arc<Motor>, run: &Arc<Run>, out: impl Read) {
    let mut reader = BufReader::new(out);
    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if let Ok(mut l) = run.log.lock() {
                    let _ = l.write_all(&buf);
                    let _ = l.flush();
                }
                if let Ok(text) = std::str::from_utf8(&buf) {
                    let t = text.trim();
                    if t.starts_with('{') {
                        motor.on_line(run, t);
                    }
                }
            }
        }
    }
}

fn copy_stderr(run: &Arc<Run>, err: impl Read) {
    let mut reader = BufReader::new(err);
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(k) => {
                if let Ok(mut l) = run.log.lock() {
                    let _ = l.write_all(&buf[..k]);
                }
            }
        }
    }
}

fn open_private(path: &Path) -> Result<File, MotorError> {
    let mut o = OpenOptions::new();
    o.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path).map_err(|e| MotorError::Io(format!("{}: {}", path.display(), e)))
}

fn exit_of(st: &std::process::ExitStatus) -> Exit {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(sig) = st.signal() {
            return Exit { code: None, signal: Some(crate::tree::unix::signal_name(sig)) };
        }
    }
    Exit { code: st.code(), signal: None }
}

fn write_exit(path: &Path, run_id: &str, exit: &Exit, stopped_by: Option<&str>, error: Option<&str>) {
    let mut fields = vec![
        ("run_id", s(run_id)),
        ("code", exit.code.map(|c| n(c)).unwrap_or(Json::Null)),
        ("signal", exit.signal.clone().map(Json::Str).unwrap_or(Json::Null)),
        ("stopped_by", stopped_by.map(s).unwrap_or(Json::Null)),
        ("ended_at", s(&iso(now_ms()))),
        ("by", s("motor")),
    ];
    if let Some(e) = error {
        fields.push(("error", s(&e.chars().take(200).collect::<String>())));
    }
    let tmp = PathBuf::from(format!("{}.tmp", path.to_string_lossy()));
    if let Ok(mut f) = open_private(&tmp) {
        let _ = f.set_len(0);
        let _ = f.write_all(obj(fields).to_string().as_bytes());
        let _ = f.sync_all();
        drop(f);
        let _ = fs::rename(&tmp, path);
    }
}
