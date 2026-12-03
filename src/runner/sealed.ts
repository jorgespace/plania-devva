// PLA-I3-7 (Corridas selladas): runs inside a container, started by El motor (motor/, ADR 0009), behind a per-project
// setting (settings.sealed). ADR 0011 holds the decision; docs/sealed-runs.md is the how-to.
//
//   runs      off (default): every run as before. verifiers: the QA lane's review runs (role qa) go into a container.
//             all: every run of the project's work lane too (Taller, PO, Artist...). A question from Preguntar and a
//             skill trial never do: they read the owner's checkout or a throwaway copy, and hold no product secret.
//   image     the product's image, warm, with its dependencies and Claude Code (deploy/sealed/Dockerfile). Default
//             plania-run-<slug>:latest.
//   scenarios_volume  the docker volume holding the product's hidden scenarios. Only a verifier container mounts it,
//             read-only, at /scenarios. Default plania-scenarios-<slug>. A worker spec that names it is refused here.
//   network   a docker network for the container (default: docker's own default).
//
// The deny rules (src/runner/deny.ts) stay as policy inside the container; the container is the wall: the run sees its
// worktree at /work, its run folder (settings, MCP config, role prompt, kit) read-only at /plania/run, Plania's hook
// scripts read-only at /plania/hooks, and nothing else of the machine. A seat's connections (Conexiones) do not reach a
// sealed run yet: their key launchers live on the machine. Claude Code's own sandbox is switched on in the run's settings.
//
// The sign-in: a container has no access to the plan login Claude keeps on the machine, so a sealed run signs in with
// a variable: CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`) in Plania's environment, or any other sign-in Claude Code
// reads from its environment. The motor passes it to docker as `-e NAME` (the value stays in docker's environment,
// never on a command line) and writes names only into its trace. A sealed run with no sign-in does not start.
import path from "node:path";
import type { ExitInfo } from "./process.js";

export const SEALED_MODES = ["off", "verifiers", "all"] as const;
export type SealedMode = (typeof SEALED_MODES)[number];
export type SealedSettings = { runs?: SealedMode; image?: string; scenarios_volume?: string; network?: string };
/** verifier: the QA lane (role qa). worker: every other run of the work lane. */
export type SealedKind = "verifier" | "worker";

export const WORK_DIR = "/work";
export const RUN_DIR = "/plania/run";
/** Plania's own hook scripts (scripts/*-hook.mjs: the secret check before a push, Camino's commit rules, the
 * connections check), read-only: plain Node files with no import of Plania's code, so the image's node runs them. */
export const HOOKS_DIR = "/plania/hooks";
export const SCENARIOS_DIR = "/scenarios";
/** The command inside the image. */
export const SEALED_COMMAND = "claude";
/** The motor's stopped_by when the container was stopped from outside (docker stop, docker kill --signal TERM). */
export const CONTAINER_STOPPED = "container";
/** How the container reaches Plania's MCP server on the machine (Docker Desktop names the host so). */
export const HOST_FROM_CONTAINER = "host.docker.internal";

const DOCKER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/;
// A reference as docker takes it: lowercase repository path, optional registry port, tag or digest.
const IMAGE_REF = /^[a-z0-9][a-z0-9._/:@-]{0,199}$/;

export type ContainerSpec = { image: string; name: string; workdir: string; mounts: string[]; network?: string };

type Parsed = { ok: true; settings: SealedSettings } | { ok: false; field: string; hint: string };

/** set_project's check of settings.sealed. */
export function parseSealedSettings(v: unknown): Parsed {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, field: "settings.sealed", hint: "an object: {runs, image, scenarios_volume, network}" };
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!["runs", "image", "scenarios_volume", "network"].includes(k)) return { ok: false, field: `settings.sealed.${k}`, hint: "runs, image, scenarios_volume or network" };
  const out: SealedSettings = {};
  if (o.runs !== undefined) {
    if (!(SEALED_MODES as readonly unknown[]).includes(o.runs)) return { ok: false, field: "settings.sealed.runs", hint: SEALED_MODES.join(", ") };
    out.runs = o.runs as SealedMode;
  }
  if (o.image !== undefined) {
    if (typeof o.image !== "string" || !IMAGE_REF.test(o.image)) return { ok: false, field: "settings.sealed.image", hint: "a docker image reference, e.g. plania-run-tienda:latest" };
    out.image = o.image;
  }
  for (const k of ["scenarios_volume", "network"] as const) {
    if (o[k] === undefined) continue;
    if (typeof o[k] !== "string" || !DOCKER_NAME.test(o[k] as string)) return { ok: false, field: `settings.sealed.${k}`, hint: "a docker name: letters, digits, _ . -" };
    out[k] = o[k] as string;
  }
  return { ok: true, settings: out };
}

export function sealedModeOf(settings: { sealed?: SealedSettings } | null | undefined): SealedMode {
  const r = settings?.sealed?.runs;
  return r && (SEALED_MODES as readonly string[]).includes(r) ? r : "off";
}

/** Whether this run goes into a container, and as what. null: as before. */
export function sealedKindOf(settings: { sealed?: SealedSettings } | null | undefined, run: { role: string; consulta: boolean; trial: boolean }): SealedKind | null {
  const mode = sealedModeOf(settings);
  if (mode === "off" || run.consulta || run.trial) return null;
  if (run.role === "qa") return "verifier";
  return mode === "all" ? "worker" : null;
}

export const imageOf = (slug: string, s: SealedSettings | undefined): string => s?.image ?? `plania-run-${slug}:latest`;
export const scenariosVolumeOf = (slug: string, s: SealedSettings | undefined): string => s?.scenarios_volume ?? `plania-scenarios-${slug}`;
export const containerNameOf = (runId: string): string => `plania-run-${runId}`.slice(0, 120);

/** A folder as the docker daemon sees it. A repo moved into WSL2 is reached from Windows as \\wsl.localhost\<distro>\...
 * (or \\wsl$\<distro>\...); the motor running docker inside that distro sees it as /... . Any other path is unchanged. */
export function dockerPath(hostPath: string): string {
  const m = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+(\\.*)?$/i.exec(hostPath);
  if (!m) return hostPath;
  return (m[1] ?? "\\").replace(/\\/g, "/");
}

/** The mounts' sources, without the container side. */
const sourceOf = (mount: string): string => {
  const cut = mount.lastIndexOf(":/");
  return cut > 0 ? mount.slice(0, cut) : mount;
};

/** The wall's one rule this side can check: a worker never mounts the scenarios volume. Throws when it would. */
export function assertWall(kind: SealedKind, spec: ContainerSpec, scenariosVolume: string): void {
  if (kind === "verifier") return;
  for (const m of spec.mounts) {
    if (sourceOf(m) === scenariosVolume || m.includes(`:${SCENARIOS_DIR}`)) throw new Error(`a worker container may not mount the scenarios volume (${scenariosVolume})`);
  }
}

/** The container a sealed run starts in. */
export function sealedContainer(input: { kind: SealedKind; slug: string; settings: SealedSettings | undefined; runId: string; cwd: string; runDir: string; hooksDir?: string }): ContainerSpec {
  const volume = scenariosVolumeOf(input.slug, input.settings);
  const mounts = [`${dockerPath(input.cwd)}:${WORK_DIR}`, `${dockerPath(input.runDir)}:${RUN_DIR}:ro`];
  if (input.hooksDir) mounts.push(`${dockerPath(input.hooksDir)}:${HOOKS_DIR}:ro`);
  if (input.kind === "verifier") mounts.push(`${volume}:${SCENARIOS_DIR}:ro`);
  const spec: ContainerSpec = { image: imageOf(input.slug, input.settings), name: containerNameOf(input.runId), workdir: WORK_DIR, mounts, ...(input.settings?.network ? { network: input.settings.network } : {}) };
  assertWall(input.kind, spec, volume);
  return spec;
}

const sepRe = /[\\/]/g;
const inside = (p: string, dir: string): string | null => {
  if (p === dir) return "";
  for (const sep of [path.sep, "/", "\\"]) if (p.startsWith(dir + sep)) return p.slice(dir.length + 1);
  return null;
};
/** A path under the run folder, as the container sees it; any other value unchanged. */
export function inRunDir(value: string, runDir: string): string {
  const rest = inside(value, runDir);
  if (rest === null) return value;
  return rest ? `${RUN_DIR}/${rest.replace(sepRe, "/")}` : RUN_DIR;
}

/** claude's arguments with the run folder's paths (settings, MCP config, role prompt, kit, references) moved. */
export const containerArgs = (args: readonly string[], runDir: string): string[] => args.map((a) => inRunDir(a, runDir));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A JSON file's text with every path under the run folder (and under Plania's hook scripts, when given) moved: the
 * settings' hooks and their data files, the MCP config. */
export function containerJson(text: string, runDir: string, hooksDir?: string): string {
  const pairs = [[runDir, RUN_DIR], ...(hooksDir ? [[hooksDir, HOOKS_DIR]] : [])] as [string, string][];
  // A hook's command holds its paths JSON-quoted inside the string (node "C:\\dir\\x.mjs"), so each path is looked for
  // both quoted and as it is; the rest of the path after the folder gets forward slashes.
  const move = (s: string): string => {
    let out = s;
    for (const [from, to] of pairs) {
      const quoted = JSON.stringify(from).slice(1, -1);
      if (quoted !== from) out = out.replace(new RegExp(`${escapeRe(quoted)}((?:(?:\\\\\\\\|/)[^"\\s\\\\/]*)*)`, "g"), (_a, rest: string) => `${to}${rest.replace(/\\\\/g, "/")}`);
      out = out.replace(new RegExp(`${escapeRe(from)}((?:[\\\\/][^"\\s\\\\/]*)*)`, "g"), (_a, rest: string) => `${to}${rest.replace(/\\/g, "/")}`);
    }
    return out;
  };
  const walk = (v: unknown): unknown => (typeof v === "string" ? move(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  const out = JSON.stringify(walk(JSON.parse(text)));
  return out;
}

/** Plania's MCP address as the container reaches it: loopback names become the host's. */
export function containerUrl(url: string): string {
  try {
    const u = new URL(url);
    if (["127.0.0.1", "localhost", "[::1]", "::1"].includes(u.hostname)) u.hostname = HOST_FROM_CONTAINER;
    return u.toString();
  } catch {
    return url;
  }
}

/** The run's settings with Claude Code's own sandbox on (it runs inside the container, on top of the wall). */
export const withClaudeSandbox = <T extends Record<string, unknown>>(claudeSettings: T): T & { sandbox: { enabled: true } } => ({ ...claudeSettings, sandbox: { enabled: true } });

// Values that only mean something on this machine: the container has its own PATH, home, temp folder and tools.
const HOST_ONLY = new Set(
  [
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "TMP", "TEMP", "PWD",
    "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT",
    "PNPM_HOME", "COREPACK_HOME", "VOLTA_HOME", "FNM_DIR", "N_PREFIX",
    "SSH_AUTH_SOCK", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_ASKPASS", "GIT_CONFIG_GLOBAL", "GH_CONFIG_DIR", "EDITOR", "VISUAL",
    "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GIT_SSL_CAINFO",
    "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_BIN",
  ].map((n) => n.toUpperCase()),
);
const HOST_PREFIX = [/^XDG_/i, /^NVM_/i, /^WSL/i];

/** The run's environment (already the allow-list of run-env.ts) less what only means something on this machine. */
export function containerEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string" || HOST_ONLY.has(k.toUpperCase()) || HOST_PREFIX.some((r) => r.test(k))) continue;
    out[k] = v;
  }
  return out;
}

const on = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";
/** True when the container's environment carries a sign-in Claude Code reads (the plan login on the machine does not
 * reach a container). Names only; the values are never looked at beyond being set. */
export function hasSignIn(env: Record<string, string | undefined>): boolean {
  if (on(env.CLAUDE_CODE_USE_BEDROCK) || on(env.CLAUDE_CODE_USE_VERTEX) || on(env.CLAUDE_CODE_USE_FOUNDRY)) return true;
  return ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].some((k) => !!env[k]?.trim());
}

export type SealedLaunch = { command: string; args: string[]; env: Record<string, string>; container: ContainerSpec };

/** Everything the motor needs to start a sealed run, or why it cannot start. */
export function sealedLaunch(input: { kind: SealedKind; slug: string; settings: SealedSettings | undefined; runId: string; cwd: string; runDir: string; hooksDir?: string; args: readonly string[]; env: NodeJS.ProcessEnv }): { ok: true; launch: SealedLaunch } | { ok: false; why: string } {
  const env = containerEnv(input.env);
  if (!hasSignIn(env)) return { ok: false, why: "sealed run has no sign-in (CLAUDE_CODE_OAUTH_TOKEN)" };
  let container: ContainerSpec;
  try {
    container = sealedContainer(input);
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, launch: { command: SEALED_COMMAND, args: containerArgs(input.args, input.runDir), env, container } };
}

/** The stop reason of a run whose container was stopped from outside; null for every other end (finishRun keeps its
 * own reason first). Only the motor writes this stopped_by, so a run outside a container never has it. */
export const sealedStopOf = (exit: Pick<ExitInfo, "stoppedBy">): string | null => (exit.stoppedBy === CONTAINER_STOPPED ? CONTAINER_STOPPED : null);
