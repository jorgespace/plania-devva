// PLA-I3-6: the motor's socket. Newline-delimited JSON over loopback TCP: one request per line, one reply per line,
// in order. Every request carries the token from <state_dir>/motor.token; <state_dir>/motor.json says where to
// connect ({port, pid, protocol, version}). Loopback TCP rather than a Unix socket or a named pipe so the one code
// path works on Linux, macOS and Windows with the standard library only.
//
//   request  {"id": 1, "token": "...", "op": "hello" | "start" | "status" | "list" | "stop" | "send" | "close_input", ...}
//   reply    {"id": 1, "ok": true, ...}   or   {"id": 1, "ok": false, "error": {"code": "RUN_NOT_FOUND", "message": "..."}}
use crate::container::ContainerSpec;
use crate::json::{self, n, obj, s, Json};
use crate::run::{Budget, Motor, MotorError, StartSpec};
use crate::tree::ProcessTree;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;

const MAX_LINE: usize = 4 * 1024 * 1024;

pub struct Config {
    pub state_dir: PathBuf,
    /// 0 picks a free port.
    pub port: u16,
    pub docker: String,
}

pub struct Handle {
    pub port: u16,
    pub token: String,
    pub motor: Arc<Motor>,
}

pub fn serve(cfg: Config, tree: Box<dyn ProcessTree>) -> std::io::Result<Handle> {
    fs::create_dir_all(&cfg.state_dir)?;
    let token = load_or_make_token(&cfg.state_dir.join("motor.token"))?;
    let listener = TcpListener::bind(("127.0.0.1", cfg.port))?;
    let port = listener.local_addr()?.port();
    let motor = Motor::new(tree, cfg.docker.clone());
    let info = obj(vec![("port", n(port)), ("pid", n(std::process::id())), ("protocol", n(crate::PROTOCOL as f64)), ("version", s(crate::VERSION))]);
    write_private_atomic(&cfg.state_dir.join("motor.json"), &info.to_string())?;
    let m = motor.clone();
    let t = token.clone();
    thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(conn) = conn else { continue };
            let m = m.clone();
            let t = t.clone();
            thread::spawn(move || handle_conn(conn, &m, &t));
        }
    });
    Ok(Handle { port, token, motor })
}

fn handle_conn(conn: TcpStream, motor: &Arc<Motor>, token: &str) {
    let Ok(mut out) = conn.try_clone() else { return };
    let mut reader = BufReader::new(conn);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match (&mut reader).take(MAX_LINE as u64 + 1).read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => return,
            Ok(k) if k > MAX_LINE => {
                let _ = out.write_all(format!("{}\n", error_reply(Json::Null, "BAD_REQUEST", "line too long").to_string()).as_bytes());
                return;
            }
            Ok(_) => {}
        }
        let text = String::from_utf8_lossy(&buf);
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let reply = handle_line(text, motor, token);
        if out.write_all(format!("{}\n", reply.to_string()).as_bytes()).is_err() {
            return;
        }
    }
}

fn error_reply(id: Json, code: &str, message: &str) -> Json {
    obj(vec![("id", id), ("ok", Json::Bool(false)), ("error", obj(vec![("code", s(code)), ("message", s(message))]))])
}

fn ok_reply(id: Json, mut fields: Vec<(&str, Json)>) -> Json {
    fields.push(("id", id));
    fields.push(("ok", Json::Bool(true)));
    obj(fields)
}

fn same(a: &str, b: &str) -> bool {
    // Length and every byte, without an early exit on the first difference.
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn handle_line(text: &str, motor: &Arc<Motor>, token: &str) -> Json {
    let req = match json::parse(text) {
        Ok(v @ Json::Obj(_)) => v,
        _ => return error_reply(Json::Null, "BAD_REQUEST", "not a JSON object"),
    };
    let id = req.get("id").cloned().unwrap_or(Json::Null);
    if !same(req.str_at("token").unwrap_or(""), token) {
        return error_reply(id, "UNAUTHORIZED", "bad token");
    }
    let op = req.str_at("op").unwrap_or("");
    let run_id = req.str_at("run_id").unwrap_or("");
    let res: Result<Vec<(&str, Json)>, (String, String)> = match op {
        "hello" => Ok(vec![("protocol", n(crate::PROTOCOL as f64)), ("version", s(crate::VERSION)), ("pid", n(std::process::id())), ("runs", n(motor.list().len() as f64))]),
        "start" => match start_spec(&req) {
            Err(m) => Err(("BAD_REQUEST".into(), m)),
            Ok(spec) => motor.start(spec).map(|i| vec![("run", i.to_json())]).map_err(err),
        },
        "status" => motor.status(run_id).map(|i| vec![("run", i.to_json())]).map_err(err),
        "list" => Ok(vec![("runs", Json::Arr(motor.list().iter().map(|i| i.to_json()).collect()))]),
        "stop" => motor.stop(run_id, req.str_at("reason").unwrap_or("asked")).map(|i| vec![("run", i.to_json())]).map_err(err),
        "send" => match req.str_at("line") {
            None => Err(("BAD_REQUEST".into(), "send needs line".into())),
            Some(line) => motor.send(run_id, line).map(|_| vec![]).map_err(err),
        },
        "close_input" => motor.close_input(run_id).map(|_| vec![]).map_err(err),
        _ => Err(("UNKNOWN_OP".into(), format!("unknown op {}", op))),
    };
    match res {
        Ok(fields) => ok_reply(id, fields),
        Err((code, message)) => error_reply(id, &code, &message),
    }
}

fn err(e: MotorError) -> (String, String) {
    (e.code().to_string(), e.message())
}

fn start_spec(req: &Json) -> Result<StartSpec, String> {
    let run_id = req.str_at("run_id").ok_or("start needs run_id")?.to_string();
    let command = req.str_at("command").ok_or("start needs command")?.to_string();
    let args = match req.get("args") {
        None | Some(Json::Null) => vec![],
        Some(Json::Arr(a)) => a.iter().map(|x| x.as_str().map(str::to_string).ok_or("args holds strings")).collect::<Result<_, _>>()?,
        _ => return Err("args is a list".into()),
    };
    let cwd = PathBuf::from(req.str_at("cwd").ok_or("start needs cwd")?);
    let log_path = PathBuf::from(req.str_at("log_path").ok_or("start needs log_path")?);
    if !log_path.is_absolute() {
        return Err("log_path must be absolute".into());
    }
    let env = match req.get("env") {
        None | Some(Json::Null) => vec![],
        Some(Json::Obj(m)) => m.iter().map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string())).ok_or("env values are strings")).collect::<Result<_, _>>()?,
        _ => return Err("env is an object".into()),
    };
    let b = req.get("budget");
    let budget = Budget {
        turns: b.and_then(|b| b.u64_at("turns")),
        time_ms: b.and_then(|b| b.u64_at("time_ms")),
        plan_tokens: b.and_then(|b| b.u64_at("plan_tokens")),
    };
    let container = match req.get("container") {
        None | Some(Json::Null) => None,
        Some(c) => Some(ContainerSpec::from_json(c)?),
    };
    Ok(StartSpec {
        run_id,
        command,
        args,
        cwd,
        env,
        log_path,
        grace_ms: req.u64_at("grace_ms").unwrap_or(30_000),
        budget,
        stdin: req.get("stdin").and_then(Json::as_bool).unwrap_or(false),
        container,
    })
}

fn load_or_make_token(path: &Path) -> std::io::Result<String> {
    if let Ok(t) = fs::read_to_string(path) {
        let t = t.trim().to_string();
        if t.len() >= 32 {
            return Ok(t);
        }
    }
    let t = random_hex(32);
    write_private_atomic(path, &t)?;
    Ok(t)
}

/// 2*bytes hex characters from the OS: /dev/urandom on Unix; on Windows the standard library's hash keys, which it
/// seeds from the system's random source (BCryptGenRandom).
pub fn random_hex(bytes: usize) -> String {
    #[cfg(unix)]
    {
        if let Ok(mut f) = fs::File::open("/dev/urandom") {
            let mut buf = vec![0u8; bytes];
            if f.read_exact(&mut buf).is_ok() {
                return buf.iter().map(|b| format!("{:02x}", b)).collect();
            }
        }
    }
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::new();
    let mut i: u64 = 0;
    while out.len() < bytes * 2 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(i);
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        out.push_str(&format!("{:016x}", h.finish()));
        i += 1;
    }
    out.truncate(bytes * 2);
    out
}

fn write_private_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = PathBuf::from(format!("{}.tmp", path.to_string_lossy()));
    {
        let mut o = fs::OpenOptions::new();
        o.create(true).write(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.mode(0o600);
        }
        let mut f = o.open(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}
