// PLA-I3-6: `plania-motor serve --state-dir <dir> [--port <n>] [--docker <bin>]`
// Runs until killed. Its runs are its children: stopping the motor does not stop Node, and restarting Node does not
// touch the motor or its runs.
use motor::server::{serve, Config};
use std::path::PathBuf;

fn usage() -> ! {
    eprintln!("usage: plania-motor serve --state-dir <dir> [--port <n>] [--docker <bin>]");
    std::process::exit(2);
}

fn main() {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some("serve") {
        usage();
    }
    let mut state_dir: Option<PathBuf> = None;
    let mut port: u16 = 0;
    let mut docker = std::env::var("PLANIA_MOTOR_DOCKER").unwrap_or_else(|_| "docker".into());
    while let Some(a) = args.next() {
        match a.as_str() {
            "--state-dir" => state_dir = args.next().map(PathBuf::from),
            "--port" => port = args.next().and_then(|p| p.parse().ok()).unwrap_or_else(|| usage()),
            "--docker" => docker = args.next().unwrap_or_else(|| usage()),
            _ => usage(),
        }
    }
    let state_dir = state_dir.unwrap_or_else(|| usage());
    match serve(Config { state_dir: state_dir.clone(), port, docker }, motor::tree::platform()) {
        Ok(h) => {
            // The token is never printed: the client reads it from motor.token.
            eprintln!("plania-motor {} listening on 127.0.0.1:{} (state {})", motor::VERSION, h.port, state_dir.display());
            loop {
                std::thread::park();
            }
        }
        Err(e) => {
            eprintln!("plania-motor: {}", e);
            std::process::exit(1);
        }
    }
}
