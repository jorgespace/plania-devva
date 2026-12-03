# Sealed runs (Corridas selladas)

PLA-I3-7. A sealed run is an agent run that El motor ([ADR 0009](adr/0009-el-motor-supervises-runs.md)) starts inside a
container built from the product's own image. The decision and its trade-offs are in
[ADR 0011](adr/0011-sealed-runs-are-containers-the-motor-starts.md). The code is `src/runner/sealed.ts`.

## What is sealed

Per project, `settings.sealed.runs`:

| Value | What goes into a container |
|---|---|
| `off` (default, or the key unset) | Nothing. Every run starts as before. |
| `verifiers` | The QA lane's review run (role `qa`). |
| `all` | The QA lane's review run, and every other run of the work lane (Taller, the PO, Artist and the rest). |

A question from Preguntar and a skill trial are never sealed: one reads a copy of the owner's checkout, the other a
throwaway copy, and neither gets the product's secrets.

"Verifier" means the QA lane in `src/runner/qa.ts` today: the review run that the lane queues once the verify list and
the pictures are done. The verify list itself (`settings.qa.verify`) is Plania's own code and runs on the machine, as
before. Plania 2's later verifier steps take this same seat.

The setting is owner-only: an agent's `set_project` gets `INVALID_FILTER` for it, like `runner` or `auto_accept`. The
owner sets it in Ajustes, «Avanzado», «Trabajo encerrado en contenedor», as JSON:

```json
{ "runs": "verifiers", "image": "plania-run-tienda:latest", "scenarios_volume": "plania-scenarios-tienda" }
```

`image` defaults to `plania-run-<slug>:latest`, `scenarios_volume` to `plania-scenarios-<slug>`. `network` names a
docker network (default: docker's own).

## What a sealed run sees

| Inside | From the machine | Mode |
|---|---|---|
| `/work` | The run's worktree (the ticket's branch) | read-write |
| `/plania/run` | The run's folder: settings, MCP config, role prompt, kit plugin, references | read-only |
| `/plania/hooks` | Plania's hook scripts (`scripts/*-hook.mjs`): the secret check before a push, Camino's commit rules | read-only |
| `/scenarios` | The scenarios volume. **Verifier containers only.** | read-only |

Nothing else of the machine: no home folder, no Claude login, no Plania checkout, no store. The container reaches
Plania's MCP server at `host.docker.internal` (the run's `PLANIA_MCP_URL` with a loopback host is rewritten).

Inside, the deny rules (`src/runner/deny.ts`) stay as policy, and Claude Code's own sandbox is switched on in the run's
settings (`"sandbox": {"enabled": true}`). The container is the wall: the deny rules say what a run should not do, the
container decides what it can reach.

A worker never mounts the scenarios volume. `sealedContainer` builds the mounts, and `assertWall` refuses a worker
spec that names the volume or `/scenarios`. `test/sealed-runs.test.ts` checks it in a real container: a worker reads its
worktree, fails to read `/scenarios`, and finds no scenario text anywhere it can reach. A verifier reads it and cannot
write to it.

What a sealed run does not get yet:

- **A seat's connections (Conexiones).** Their key launchers and Plania's key proxy live on the machine, so a sealed
  run carries none. The run's events do not list them as skipped.
- **A resumed session.** The Claude session lives in the container and goes with it, so a sealed run always starts
  fresh. QA never resumed anyway.

## The sign-in

A container cannot use the plan login Claude Code keeps on the machine. A sealed run signs in with a variable:

1. On the machine, run `claude setup-token` and keep the token it prints.
2. Put it in Plania's `.env` as `CLAUDE_CODE_OAUTH_TOKEN=...`. `.env` stays out of git, and Claude Code's own variables
   reach runs as before (`src/runner/run-env.ts`). Any other sign-in Claude Code reads from its environment (an API
   key, Bedrock, Vertex, Foundry) works the same way.
3. Restart Plania's service yourself so it reads the new value.

The motor passes the variable to `docker run` as `-e CLAUDE_CODE_OAUTH_TOKEN`: docker reads the value from its own
environment, so the value is never on a command line, and the motor's trace records variable names only. A sealed run
with no sign-in does not start (`fail: sealed run has no sign-in`). `test/sealed-runs.test.ts` scans every log, trace,
exit file, run folder, row and console line this side writes for an invented value, and `motor/tests/motor.rs` scans
the motor's log, trace, exit file and docker calls.

Variables that only mean something on the machine (PATH, HOME, the Windows folders, the ssh agent, `CLAUDE_CONFIG_DIR`)
are left out of the container's environment.

## The product image

`deploy/sealed/Dockerfile` is the template: a Node base, Claude Code at a pinned version, bubblewrap and socat for
Claude Code's sandbox, git, and the product's dependencies fetched from its lockfile so an install in `/work` is
quick. Build it from the product's repo:

```bash
docker build -f <plania>/deploy/sealed/Dockerfile --build-arg CLAUDE_CODE_VERSION=<version> -t plania-run-<slug>:latest .
```

Rebuild it when the lockfile or the Claude Code version changes.

## The scenarios volume

Hidden scenarios are what QA checks a delivery against and the builder must never see. Keep them in a docker volume:

```bash
docker volume create plania-scenarios-<slug>
docker run --rm -v plania-scenarios-<slug>:/scenarios -v "$PWD/escenarios:/in:ro" <any local image with a shell> sh -c 'cp -r /in/. /scenarios/'
```

Only verifier containers mount it, read-only.

## Moving a product repo into WSL2

On Windows, a Windows folder mounted into a Linux container is slow: every file read crosses the VM boundary. Keep the
product's repo, and Plania's worktrees for it, inside the WSL2 distribution instead. Plania does not move anything by
itself; these are the owner's steps, one product at a time, with no run of that product live:

1. In the WSL2 distribution (for example Ubuntu), clone the repo fresh, rather than copying the Windows folder (that
   keeps CRLF and permission noise out):
   ```bash
   mkdir -p ~/repos && cd ~/repos && git clone <the repo's remote> <slug>
   ```
   Bring over any branch that exists only on the machine with `git push` from the old checkout first.
2. Copy the app's env file (`.env.local` or the one Máquinas names) from the old checkout into the new one by hand.
3. In Plania, Despliegue › Repositorio y ramas: point the project at the new folder as Windows sees it,
   `\\wsl.localhost\Ubuntu\home\<user>\repos\<slug>`. Plania mounts such a folder by its Linux path
   (`/home/<user>/repos/<slug>`), which is right when docker runs inside that distribution.
4. Set `PLANIA_WORKTREES_ROOT` (if you use one) to a folder in the same distribution, so new worktrees are made there.
5. Run the motor from inside the distribution, so the docker client it runs resolves Linux paths there.
6. Rebuild the product image from the new folder.
7. Once a run has gone through, remove the old Windows checkout and its worktrees (`git worktree prune`).

## Stopping

Plania's own stop (the screen's Detener, a time limit) goes through the motor, which asks the container to stop and
removes it. A container stopped from outside Plania (`docker stop`, or a TERM or INT sent to it) ends the run as
**stopped**, not failed: the motor sees the docker client end with 143 or 130 (or by that signal) when it did not ask,
writes `stopped_by: "container"`, and the runner ends the run as `stopped: container`. A KILL (137) still reads as a
failure, because the out-of-memory killer ends a container the same way.

## Not exercised on this machine

- The product image has not been built, and no real `claude` has run inside a container: the tests use a fake motor
  (Node side) and a fake docker (the motor's tests), plus one real container from the local `rust:1-slim-bookworm`
  image for the scenarios wall.
- Claude Code's sandbox inside the container (bubblewrap inside docker can need extra capabilities depending on the
  host's seccomp profile) has not been tried.
- `host.docker.internal` reaching a server bound to 127.0.0.1 holds on Docker Desktop. On a Linux docker engine the
  container needs `--add-host host.docker.internal:host-gateway` and Plania listening where the bridge can reach it;
  the motor does not pass that flag yet.
- The `\\wsl.localhost` path rule assumes the motor runs docker inside that distribution.
