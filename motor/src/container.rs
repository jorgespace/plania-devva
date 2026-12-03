// PLA-I3-6: a run inside a container. The motor runs the docker client as the run's process (so its output, input and
// tree are handled like any run) and owns the container by name: it stops it with the run and always removes it when
// the run ends, so a budget stop or a crash of the run leaves no container behind.
//
// Environment values never go on the docker command line: `-e NAME` makes docker read the value from its own
// environment, which the motor sets on the docker process. The trace records names only.
use crate::json::Json;
use std::process::{Command, Stdio};

#[derive(Debug, Clone)]
pub struct ContainerSpec {
    pub image: String,
    pub name: String,
    pub workdir: Option<String>,
    /// docker -v values, e.g. /host/path:/work
    pub mounts: Vec<String>,
    pub network: Option<String>,
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 120
        && name.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
}

impl ContainerSpec {
    pub fn from_json(v: &Json) -> Result<ContainerSpec, String> {
        let image = v.str_at("image").ok_or("container.image is required")?.to_string();
        let name = v.str_at("name").ok_or("container.name is required")?.to_string();
        if !valid_name(&name) {
            return Err("container.name may hold letters, digits, _ . - only".into());
        }
        if image.is_empty() || image.starts_with('-') {
            return Err("container.image is not valid".into());
        }
        let mounts = match v.get("mounts") {
            None | Some(Json::Null) => vec![],
            Some(Json::Arr(a)) => a.iter().map(|m| m.as_str().map(str::to_string).ok_or("container.mounts holds strings")).collect::<Result<_, _>>()?,
            _ => return Err("container.mounts is a list".into()),
        };
        Ok(ContainerSpec {
            image,
            name,
            workdir: v.str_at("workdir").map(str::to_string),
            mounts,
            network: v.str_at("network").map(str::to_string),
        })
    }

    /// The docker arguments for `docker run`; env_names are passed as `-e NAME` (values come from the environment).
    pub fn run_args(&self, run_id: &str, env_names: &[String], stdin: bool, command: &str, args: &[String]) -> Vec<String> {
        let mut out: Vec<String> = vec!["run".into(), "--rm".into(), "--init".into()];
        if stdin {
            out.push("-i".into());
        }
        out.push("--name".into());
        out.push(self.name.clone());
        out.push("--label".into());
        out.push(format!("plania.run={}", run_id));
        if let Some(net) = &self.network {
            out.push("--network".into());
            out.push(net.clone());
        }
        if let Some(w) = &self.workdir {
            out.push("-w".into());
            out.push(w.clone());
        }
        for m in &self.mounts {
            out.push("-v".into());
            out.push(m.clone());
        }
        for n in env_names {
            out.push("-e".into());
            out.push(n.clone());
        }
        out.push(self.image.clone());
        out.push(command.into());
        out.extend(args.iter().cloned());
        out
    }
}

fn docker(bin: &str, args: &[&str]) {
    let mut c = Command::new(bin);
    c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let _ = c.status();
}

/// Ask the container's main process to stop (SIGINT through docker).
pub fn ask(bin: &str, name: &str) {
    docker(bin, &["kill", "--signal", "INT", name]);
}

/// PLA-I3-7: the stopped_by of a run whose container was stopped from outside the motor (`docker stop`, or a TERM or
/// INT sent to it). Plania ends such a run as stopped, not failed.
pub const STOPPED_FROM_OUTSIDE: &str = "container";

/// PLA-I3-7: true when a container run ended the way a stop from outside ends it. The docker client exits with the
/// container's status: 128 + the signal its init passed on (143 for TERM, 130 for INT); a client killed by that signal
/// itself counts the same. A KILL (137) is not counted: the kernel's out-of-memory killer ends a run the same way.
pub fn stopped_from_outside(code: Option<i32>, signal: Option<&str>) -> bool {
    matches!(code, Some(130) | Some(143)) || matches!(signal, Some("SIGINT") | Some("SIGTERM"))
}

/// Remove the container whatever its state. Safe to call twice.
pub fn remove(bin: &str, name: &str) {
    docker(bin, &["rm", "-f", name]);
}
