// PLA-I3-6: a run's process tree, behind one interface so the platform parts stay apart.
//
// Unix (verified by `pnpm motor:test` on Linux): the run leads a process group of its own; ask is SIGINT to the group,
// terminate SIGTERM, kill SIGKILL, so subagents and tools stop with it.
// Windows (written, not built or run yet: the machine has no Rust toolchain and the tests run in a Linux container):
// the run gets a new process group with no window; there is no signal to ask with, so ask and terminate are
// `taskkill /T` (a polite close that console programs may ignore) and kill is `taskkill /T /F`, which ends the tree.
use std::process::Command;

pub trait ProcessTree: Send + Sync {
    /// Called on the command before it starts: put the run in a tree of its own.
    fn configure(&self, cmd: &mut Command);
    /// Ask the tree to stop (claude saves its turn on SIGINT).
    fn ask(&self, pid: u32);
    /// Tell the tree to stop.
    fn terminate(&self, pid: u32);
    /// End every process of the tree.
    fn kill(&self, pid: u32);
    /// True while any process of the tree is alive.
    fn alive(&self, pid: u32) -> bool;
}

pub fn platform() -> Box<dyn ProcessTree> {
    #[cfg(unix)]
    {
        Box::new(unix::GroupTree)
    }
    #[cfg(windows)]
    {
        Box::new(windows::TaskkillTree)
    }
}

#[cfg(unix)]
pub mod unix {
    use super::ProcessTree;
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    pub const SIGINT: i32 = 2;
    pub const SIGKILL: i32 = 9;
    pub const SIGTERM: i32 = 15;

    fn signal_group(pgid: u32, sig: i32) -> bool {
        if pgid == 0 || pgid > i32::MAX as u32 {
            return false;
        }
        // SAFETY: kill(2) with a negative pid signals the process group; it has no memory effects.
        unsafe { kill(-(pgid as i32), sig) == 0 }
    }

    pub struct GroupTree;

    impl ProcessTree for GroupTree {
        fn configure(&self, cmd: &mut Command) {
            cmd.process_group(0);
        }
        fn ask(&self, pid: u32) {
            signal_group(pid, SIGINT);
        }
        fn terminate(&self, pid: u32) {
            signal_group(pid, SIGTERM);
        }
        fn kill(&self, pid: u32) {
            signal_group(pid, SIGKILL);
        }
        fn alive(&self, pid: u32) -> bool {
            if signal_group(pid, 0) {
                return true;
            }
            // EPERM means the group exists but belongs to someone else.
            std::io::Error::last_os_error().raw_os_error() == Some(1)
        }
    }

    pub fn signal_name(sig: i32) -> String {
        match sig {
            1 => "SIGHUP".into(),
            2 => "SIGINT".into(),
            9 => "SIGKILL".into(),
            13 => "SIGPIPE".into(),
            15 => "SIGTERM".into(),
            n => format!("SIG{}", n),
        }
    }
}

#[cfg(windows)]
pub mod windows {
    use super::ProcessTree;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    fn taskkill(pid: u32, force: bool) {
        let mut c = Command::new("taskkill");
        c.arg("/T");
        if force {
            c.arg("/F");
        }
        c.arg("/PID").arg(pid.to_string());
        c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        c.creation_flags(CREATE_NO_WINDOW);
        let _ = c.status();
    }

    pub struct TaskkillTree;

    impl ProcessTree for TaskkillTree {
        fn configure(&self, cmd: &mut Command) {
            cmd.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
        }
        fn ask(&self, pid: u32) {
            taskkill(pid, false);
        }
        fn terminate(&self, pid: u32) {
            taskkill(pid, false);
        }
        fn kill(&self, pid: u32) {
            taskkill(pid, true);
        }
        fn alive(&self, pid: u32) -> bool {
            // Only the root is checked: Windows has no group to ask about. A Job Object would close this gap.
            let out = Command::new("tasklist")
                .args(["/FI", &format!("PID eq {}", pid), "/NH", "/FO", "CSV"])
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output();
            match out {
                Ok(o) => String::from_utf8_lossy(&o.stdout).contains(&format!("\"{}\"", pid)),
                Err(_) => false,
            }
        }
    }
}
