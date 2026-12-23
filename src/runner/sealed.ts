// PLA-I3-7, PLA-I83-7 (Trabajo encerrado): a per-project setting (settings.sealed) that walls a run in on the Mac.
// docs/sealed-runs.md is the how-to; ADR 0010 holds the decision.
//
//   runs  off (default): every run as before. verifiers: the QA lane's review runs (role qa) are sealed. all: every
//         run of the project's work lane too (Taller, PO, Artist...). A question from Preguntar and a skill trial never
//         are: they read the owner's checkout or a throwaway copy, and hold no product secret.
//
// The wall is the one PLA-I83-2 measured under `claude -p` with the runner's flags: Claude Code's own sandbox
// (Seatbelt) in the run's --settings file, so no process the run's shell starts can read Plania's checkout (its .env
// holds Plania's keys) or any other Plania place on the Mac, plus permission deny rules (src/runner/deny.ts
// sealedDenyRules) for Claude's own Read and Edit tools. PLA-I93-5: a verifier and a worker get the same wall now
// (the hidden scenarios folder a verifier could read went with El mundo).
//
// Not walled (docs/sealed-runs.md): hooks and MCP servers run outside the sandbox (so a sealed run carries no
// Conexiones), loopback ports are reachable (the live database is held by the deny rules and, once the owner sets it,
// by the password rule), and the macOS keychain. A sealed run signs in with the subscription only.
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { rulePath, sealedRules } from "./deny.js";
import { claudeSignIn } from "./run-env.js";
import { lastGoodFile } from "../ops/last-good.js";

export const SEALED_MODES = ["off", "verifiers", "all"] as const;
export type SealedMode = (typeof SEALED_MODES)[number];
// image, network: only for a run sealed in a container (src/runner/sealed-container.ts), which this fork keeps.
export type SealedSettings = { runs?: SealedMode; image?: string; network?: string };
/** verifier: the QA lane (role qa). worker: every other run of the work lane. */
export type SealedKind = "verifier" | "worker";

type Parsed = { ok: true; settings: SealedSettings } | { ok: false; field: string; hint: string };

/** set_project's check of settings.sealed. */
const DOCKER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/;
// A reference as docker takes it: lowercase repository path, optional registry port, tag or digest.
const IMAGE_REF = /^[a-z0-9][a-z0-9._/:@-]{0,199}$/;

export function parseSealedSettings(v: unknown): Parsed {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ok: false, field: "settings.sealed", hint: "an object: {runs, image, network}" };
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!["runs", "image", "network"].includes(k)) return { ok: false, field: `settings.sealed.${k}`, hint: "runs, image or network" };
  const out: SealedSettings = {};
  if (o.runs !== undefined) {
    if (!(SEALED_MODES as readonly unknown[]).includes(o.runs)) return { ok: false, field: "settings.sealed.runs", hint: SEALED_MODES.join(", ") };
    out.runs = o.runs as SealedMode;
  }
  if (o.image !== undefined) {
    if (typeof o.image !== "string" || !IMAGE_REF.test(o.image)) return { ok: false, field: "settings.sealed.image", hint: "a docker image reference, e.g. plania-run-tienda:latest" };
    out.image = o.image;
  }
  for (const k of ["network"] as const) {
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

/** Whether this run is sealed, and as what. null: as before. The kind decides only whether settings.sealed.runs
 *  verifiers seals it; both kinds get the same wall.
 *  PLA-I86-1: a function seat's run is sealed by its function: the verifier as the verifier, the worker, planner and
 *  tender as a worker. Its role (runs_as) is not asked. */
export function sealedKindOf(settings: { sealed?: SealedSettings } | null | undefined, run: { role: string; consulta: boolean; trial: boolean; fn?: string | null }): SealedKind | null {
  const mode = sealedModeOf(settings);
  if (mode === "off" || run.consulta || run.trial) return null;
  if (run.fn ? run.fn === "verifier" : run.role === "qa") return "verifier";
  return mode === "all" ? "worker" : null;
}

/** The domains a sealed run's shell may reach (PLA-I83-2: enough for git, GitHub and npm packages). */
export const SEALED_DOMAINS = ["github.com", "api.github.com", "codeload.github.com", "registry.npmjs.org"] as const;

export type MacSandbox = {
  enabled: true;
  failIfUnavailable: true;
  allowUnsandboxedCommands: false;
  filesystem: { denyRead: string[]; allowRead: string[]; allowWrite: string[] };
  network: { allowLocalBinding: true; allowedDomains: string[] };
};

/** The package managers' caches a run writes to (PLA-I83-2: npm failed with EPERM on ~/.npm without them). */
export const packageCaches = (home: string): string[] => [path.join(home, ".npm"), path.join(home, "Library", "pnpm"), path.join(home, "Library", "Caches", "pnpm"), path.join(home, ".cache")];

const under = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** The wall's rule this side can check: Plania's checkout is denied and nothing inside it is readable but the
 * heavy-work shim and, on Plania itself, its .git. Throws when broken. */
export function assertMacWall(sandbox: MacSandbox, checkout: string, shim: string): void {
  if (!sandbox.filesystem.denyRead.includes(checkout)) throw new Error("Plania's checkout is not denied");
  for (const p of sandbox.filesystem.allowRead) {
    if (under(p, checkout) && p !== shim && p !== path.join(checkout, ".git")) throw new Error(`a sealed run may not read ${p} inside Plania's checkout`);
  }
}

export type MacWallInput = {
  /** Plania's own checkout (serverRoot()). */
  checkout: string;
  /** The runner's worktrees folder: the heavy-work queue's slots live under it. */
  worktreesRoot: string;
  /** The heavy-work shim every npm/pnpm of a Taller run goes through (inside the checkout). */
  shim: string;
  /** The project is Plania itself: its worktrees share the checkout's .git. */
  self: boolean;
  /** PLA-257: every other Plania place on the Mac (planiaPlaces): denied like the checkout. */
  others?: readonly string[];
  home?: string;
};

/** The sandbox block and the deny rules of a sealed run (PLA-I83-2's measured settings). */
export function macWall(input: MacWallInput): { sandbox: MacSandbox; deny: string[] } {
  const home = input.home ?? os.homedir();
  const { checkout } = input;
  const allowRead = [...(under(input.shim, checkout) ? [input.shim] : []), ...(input.self ? [path.join(checkout, ".git")] : [])];
  const allowWrite = [path.join(input.worktreesRoot, ".plania-heavy", "slots"), ...packageCaches(home), ...(input.self ? [path.join(checkout, ".git")] : [])];
  const others = [...(input.others ?? [])].filter((o) => o !== checkout);
  const sandbox: MacSandbox = {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    filesystem: { denyRead: [checkout, ...others], allowRead, allowWrite },
    network: { allowLocalBinding: true, allowedDomains: [...SEALED_DOMAINS] },
  };
  assertMacWall(sandbox, checkout, input.shim);
  return { sandbox, deny: [...sealedRules(checkout), ...others.flatMap((o) => placeRules(o))] };
}

const placeRules = (p: string): string[] => [`Read(${rulePath(p)}/**)`, `Edit(${rulePath(p)}/**)`];

export type PlaniaPlacesInput = {
  /** This server's checkout (serverRoot()): already denied, left out of the list. */
  checkout: string;
  /** The runner's worktrees folder: a place that holds it is never denied (a run works there). */
  worktreesRoot: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Reads a file, null when it is missing (tests). */
  read?: (file: string) => string | null;
};

/** The launchd service's label (src/packaging/service.ts LAUNCHD_LABEL), read here without that module. */
const SERVICE_PLIST = ["Library", "LaunchAgents", "com.plania.server.plist"];

const readOrNull = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** PLA-257: every Plania place on this Mac a walled run or check may not read, beyond this server's own checkout:
 * the folder of every other install the machine records (the launchd service's WorkingDirectory, and the root of the
 * last good start, both the default record and this server's), and Plania's own folders in the home (~/.config/plania
 * holds the GitHub token file and the kept test passwords; ~/.plania the capture helper). A second server on the same Mac (a guided test's throwaway) walled only its own checkout, so its runs
 * could read the first install's .env. Generic: no project is named. A place that is the home folder, holds it, or
 * holds the runner's worktrees folder is left out, so a run's own copy stays readable. */
export function planiaPlaces(input: PlaniaPlacesInput): string[] {
  const home = path.resolve(input.home ?? os.homedir());
  const env = input.env ?? process.env;
  const read = input.read ?? readOrNull;
  const found = [path.join(home, ".config", "plania"), path.join(home, ".plania")];
  for (const file of new Set([lastGoodFile(env), path.join(home, ".config", "plania", "last-good.json")])) {
    const text = read(file);
    if (!text) continue;
    try {
      const root = (JSON.parse(text) as { root?: unknown }).root;
      if (typeof root === "string") found.push(root);
    } catch {
      // A broken record names no install.
    }
  }
  const plist = read(path.join(home, ...SERVICE_PLIST));
  const dir = plist?.match(/<key>WorkingDirectory<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
  if (dir) found.push(dir.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
  const checkout = path.resolve(input.checkout);
  const worktrees = path.resolve(input.worktreesRoot);
  const out = new Set<string>();
  for (const f of found) {
    if (!path.isAbsolute(f)) continue;
    const p = path.resolve(f);
    if (p === checkout || under(home, p) || under(worktrees, p)) continue;
    out.add(p);
  }
  return [...out].sort();
}

/** null when a sealed run may start with this sign-in; the subscription only (CLAUDE_CODE_OAUTH_TOKEN from
 * `claude setup-token` is one), never an API key, Bedrock, Vertex or Foundry. */
export const sealedSignInProblem = (env: NodeJS.ProcessEnv): string | null => (claudeSignIn(env) === "plan" ? null : "sealed run needs the subscription sign-in");

/** null when the run's folder is outside Plania's checkout. */
export const sealedFolderProblem = (cwd: string, checkout: string): string | null =>
  under(path.resolve(cwd), checkout) ? "sealed run folder is inside a hidden folder" : null;

/** Which wall a sealed run gets on this machine: a container when El motor is set up (PLANIA_MOTOR_DIR), else the Mac's
 * own sandbox, else none (a run that must be sealed then does not start). */
export const wallOf = (motorDir: string | null | undefined, platform: NodeJS.Platform = process.platform): "container" | "mac" | null =>
  motorDir ? "container" : platform === "darwin" ? "mac" : null;
