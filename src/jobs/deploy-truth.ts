// PLA-I74-8: what the host says about the newest production deploy, kept as data so the screen can tell a failed
// release from a slow one. The Vercel poller (src/jobs/vercel.ts) writes it from every deploy state; without a Vercel
// token the GitHub poller (src/jobs/github.ts) writes it from the commit statuses the host posts on the release branch.
//
//   building  the host is still building the production version
//   error     the host's production build failed: log holds the excerpt the owner sees, fix_key the Taller step
//             «Pedir arreglo» made for it
//   checking  the deploy is READY but the production URL has not answered yet: not «En producción» yet
//   live      READY and the production URL answered
//
// One row per project in poll_state (source "deploy"); no migration.
import type { CaminoKeyStore } from "../camino/keys.js";
import { caminoRow } from "../camino/store.js";
import { prodEnvOf } from "../camino/prod.js";
import type { CaminoConfig } from "../camino/types.js";
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { readerOf, storeOf } from "../store/port.js";
import type { Reader } from "../store/types.js";
import { vercelTokenOf } from "./deploy-host.js";
import type { Fetch } from "./github.js";

export type DeployState = "building" | "error" | "checking" | "live";
export type DeployTruth = {
  state: DeployState;
  provider: "vercel" | "github";
  deployment_id: string;
  sha: string | null;
  // The host's page for the deploy (Vercel's inspector, the status target).
  url: string | null;
  // The address probed for a live answer, and what it answered (null: no answer at all).
  probe_url: string | null;
  probe_status: number | null;
  log: string | null;
  created_at: string;
  seen_at: string;
  fix_key: string | null;
};

export const DEPLOY_SOURCE = "deploy";

export async function readDeployTruth(db: Db, projectId: string): Promise<DeployTruth | null> {
  return truthIn(readerOf(db), projectId);
}

async function truthIn(r: Reader, projectId: string): Promise<DeployTruth | null> {
  const row = await r.get("pollState", { projectId, source: DEPLOY_SOURCE });
  const t = (row?.cursor as { prod?: DeployTruth } | undefined)?.prod;
  return t && typeof t.state === "string" ? t : null;
}

// PLA-I56-1: what "released" means for a project. env: the release target env runs the merge commit (a
// deploy the pollers see). branch: the release branch contains it, for a project with no deploy (local
// apps, libraries). settings.release_on says it; unset, a project with a deploy integration (Vercel) or
// with a commit recorded for its release env is env, any other is branch.
export const releaseBranchOf = (p: Pick<Project, "settings">): string => p.settings.release?.into ?? "main";
export const mayReleaseByBranch = (p: Pick<Project, "settings">): boolean => p.settings.release_on === "branch" || (p.settings.release_on === undefined && !p.settings.vercel);

// PLA-I92-8: the hosts that put the release branch in production by themselves (a push deploys). A Mac service, an own
// server or GitHub Releases are released by hand or by a command, not watched as a deploy.
const DEPLOY_HOSTS: ReadonlySet<string> = new Set(["vercel", "netlify", "render", "railway", "fly", "cloudflare"]);
export type DeployHost = { provider: string; project: string | null; url: string | null };

/** PLA-I92-8: the host that deploys production, from the same facts Despliegue shows: the project's Vercel settings,
 * else the server of Camino's production environment (prodEnvOf). Null: nothing deploys it. Pure. */
export function deployHostFrom(p: Pick<Project, "settings">, config: CaminoConfig): DeployHost | null {
  if (p.settings.vercel?.project_id) return { provider: "vercel", project: p.settings.vercel.project_id, url: null };
  const env = prodEnvOf(config, p.settings.release ?? null);
  const provider = env?.server?.provider ?? null;
  return env && provider && DEPLOY_HOSTS.has(provider) ? { provider, project: env.server.project?.trim() || null, url: env.url ?? null } : null;
}

export async function deployHostOf(db: Db, p: Pick<Project, "id" | "settings">): Promise<DeployHost | null> {
  return deployHostFrom(p, (await caminoRow(db, p.id)).config ?? {});
}

// PLA-I92-8 (review): a host Plania can read. Without a Vercel key only the GitHub poller's commit statuses
// (pollHostStatuses) write the production commit, so a Fly or Railway host that posts none would hold every merged step
// in Merged for good. A host counts as deploying only once it can be read: Vercel with its settings or a key, or any
// host whose deploy answer was seen at least once. Otherwise the project keeps releasing by branch.
export type DeployHostSight = { host: DeployHost | null; readable: boolean };
export type DeploySightDeps = { env?: Record<string, string | undefined>; keys?: CaminoKeyStore };
export async function deployHostSight(db: Db, p: Pick<Project, "id" | "settings"> & { slug?: string }, deps: DeploySightDeps = {}): Promise<DeployHostSight> {
  const host = await deployHostOf(db, p);
  if (!host) return { host: null, readable: false };
  if (host.provider === "vercel") {
    if (p.settings.vercel?.project_id) return { host, readable: true };
    const key = p.slug ? await vercelTokenOf({ slug: p.slug }, p.settings.vercel ?? {}, deps).catch(() => null) : null;
    if (key) return { host, readable: true };
  }
  return { host, readable: !!(await readDeployTruth(db, p.id)) };
}

/** PLA-207: the project releases by branch now: release_on says so, or it may and neither a deploy for its release env
 * nor any host answer was ever seen (PLA-170: once a host spoke, the branch alone no longer counts). The release rule
 * (jobs/github.ts releaseMerged) and a merged step's turn (state/turn-facts.ts) read this one answer. */
export async function releasesByBranch(db: Db, p: Pick<Project, "id" | "settings"> & { slug?: string }, deps: DeploySightDeps = {}): Promise<boolean> {
  if (p.settings.release_on === "branch") return true;
  if (!mayReleaseByBranch(p)) return false;
  // PLA-I92-8: a host set on Despliegue's production environment deploys it, even before its first deploy was read:
  // Publicar said «no se despliega» on a project whose Vercel server deployed the merge 1.5 min later. Only a host
  // Plania can read counts (deployHostSight): one it can never see would hold the release in Merged for good.
  if ((await deployHostSight(db, p, deps)).readable) return false;
  const env = p.settings.release_target ?? "prod";
  const state = await readerOf(db).get("envStates", { projectId: p.id, env });
  return !state?.commit && !(await readDeployTruth(db, p.id));
}

/** PLA-189: two readings of one failed release. The GitHub status and Vercel's own API name the same deploy with
 * different ids, so a failure on the same commit read by the other reader is the same release. */
export function sameFailedRelease(a: Pick<DeployTruth, "deployment_id" | "state" | "sha">, b: Pick<DeployTruth, "deployment_id" | "state" | "sha">): boolean {
  if (a.deployment_id === b.deployment_id) return true;
  if (a.state !== "error" || b.state !== "error" || !a.sha || !b.sha) return false;
  const x = a.sha.toLowerCase();
  const y = b.sha.toLowerCase();
  return Math.min(x.length, y.length) >= 7 && (x.startsWith(y) || y.startsWith(x));
}

/** Store the newest production deploy. A fix step already asked for the same deploy is kept (PLA-189: also when the
 * other reader names it), and an open fix step gets a build log that arrived after it was made. */
export async function writeDeployTruth(db: Db, projectId: string, next: Omit<DeployTruth, "fix_key" | "seen_at"> & { seen_at?: string }, now = new Date()): Promise<DeployTruth> {
  // The row is read and written in one write, so a fix key set meanwhile is not lost.
  const { t, before } = await storeOf(db).write(projectId, {}, async (uow) => {
    const before = await truthIn(uow, projectId);
    const kept = before?.fix_key && sameFailedRelease(before, { ...next }) ? before.fix_key : null;
    const t: DeployTruth = { ...next, seen_at: next.seen_at ?? now.toISOString(), fix_key: kept };
    const at = { projectId, source: DEPLOY_SOURCE };
    const patch = { cursor: { prod: t }, polledAt: uow.now, error: t.state === "error" ? "production deploy failed" : null };
    if (await uow.get("pollState", at)) await uow.update("pollState", at, patch);
    else await uow.insert("pollState", { ...at, ...patch });
    return { t, before };
  });
  if (t.fix_key && t.log && t.log !== before?.log) {
    // Loaded on use: deploy-fix imports this file. After the write: it writes the step itself.
    const { refreshFixLog } = await import("../api/deploy-fix.js");
    await refreshFixLog(db, projectId, t).catch((e) => console.error(`[jobs] deploy fix log: ${e instanceof Error ? e.message : String(e)}`));
  }
  return t;
}

/** «Pedir arreglo» made a Taller step for this failed deploy. */
export async function setDeployFix(db: Db, projectId: string, deploymentId: string, key: string): Promise<void> {
  await storeOf(db).write(projectId, {}, async (uow) => {
    const t = await truthIn(uow, projectId);
    if (!t || t.deployment_id !== deploymentId) return;
    await uow.update("pollState", { projectId, source: DEPLOY_SOURCE }, { cursor: { prod: { ...t, fix_key: key } } });
  });
}

const PROBE_MS = 10_000;

/** A live answer: any HTTP answer below 400 from the production URL, within ten seconds. */
export async function probeLive(fetch: Fetch, url: string): Promise<{ ok: boolean; status: number | null }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), PROBE_MS);
  try {
    const res = await fetch(url, { headers: { "User-Agent": "plania-deploy-check" }, signal: ctl.signal });
    return { ok: res.status >= 200 && res.status < 400, status: res.status };
  } catch {
    return { ok: false, status: null };
  } finally {
    clearTimeout(timer);
  }
}

/** The address that must answer before a deploy counts as in production: settings.vercel.production_url, else the
 * health or plain URL of Camino's production environment, else the fallback (the deploy's own URL). */
export async function productionUrlOf(db: Db, p: Project, fallback: string | null): Promise<string | null> {
  const own = p.settings.vercel?.production_url?.trim();
  if (own) return own;
  const row = await caminoRow(db, p.id);
  const env = prodEnvOf(row.config, p.settings.release ?? null);
  return env?.health?.url?.trim() || env?.url?.trim() || fallback;
}

const MAX_LINES = 30;
const MAX_CHARS = 3000;
const ERRORISH = /\b(error|failed|fail|cannot|can't|not found|exit code|ERR!|TypeError|SyntaxError)\b/i;

/** The part of a build log the owner sees: from a few lines before the first error-looking line, else the tail. */
export function logExcerpt(lines: string[]): string | null {
  const clean = lines.map((l) => l.replace(/\u001b\[[0-9;]*m/g, "").trimEnd()).filter((l) => l.trim());
  if (!clean.length) return null;
  const first = clean.findIndex((l) => ERRORISH.test(l));
  const from = first < 0 ? Math.max(0, clean.length - MAX_LINES) : Math.max(0, Math.min(first - 3, clean.length - MAX_LINES));
  let out = clean.slice(from, from + MAX_LINES).join("\n");
  if (out.length > MAX_CHARS) out = out.slice(out.length - MAX_CHARS);
  return out;
}
