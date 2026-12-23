// PLA-I110-2: a project's map, read from its start branch and stored with the commit read. It is read again when that
// branch moves: right after the GitHub poller sees a PR merge into it (src/jobs/github.ts), on the mapa job's sweep
// (src/jobs/mapa.ts, for merges the poller does not see: a project with no GitHub, a push), and when the owner asks
// (POST /api/company/projects/:slug/mapa/leer). Reading uses git only (fetch the start branch, ls-tree, cat-file):
// nothing of the project is installed, built or started.
import type { Db } from "../../db/client.js";
import type { Project } from "../../db/schema.js";
import { bus } from "../../events.js";
import { fetchStart, realGit, startCommit, type Git } from "../../brand/logos.js";
import { readerOf } from "../../store/port.js";
import { repoPathOf } from "../../runner/worktree.js";
import { startBranchOf } from "../../runner/start-branch.js";
import { gitView, readApp } from "./read/index.js";
import { saveMap } from "./store.js";

export type MapDeps = { git?: Git; now?: () => number; env?: NodeJS.ProcessEnv };
export type MapReadResult = { status: "read" | "same" | "no_repo"; commit: string | null; screens: number };

let defaults: MapDeps = {};
/** Tests set these once for every path that reads a map (the job, the merge hook, the route). @public */
export const setMapDeps = (d: MapDeps): void => {
  defaults = d;
};

const inFlight = new Map<string, Promise<MapReadResult>>();

/** Reads the project's map at its start branch unless the stored one is from that commit already (force reads anyway). */
export function readProjectMap(db: Db, p: Project, opts: { force?: boolean; fetch?: boolean } = {}, deps: MapDeps = defaults): Promise<MapReadResult> {
  const running = inFlight.get(p.id);
  if (running) return running;
  const run = doRead(db, p, opts, deps).finally(() => inFlight.delete(p.id));
  inFlight.set(p.id, run);
  return run;
}

async function doRead(db: Db, p: Project, opts: { force?: boolean; fetch?: boolean }, deps: MapDeps): Promise<MapReadResult> {
  if (p.settings?.local?.no_code) return { status: "no_repo", commit: null, screens: 0 };
  const git = deps.git ?? realGit;
  const repo = repoPathOf(p.slug, p.settings, deps.env);
  const branch = startBranchOf(p.settings);
  await fetchStart(git, repo, branch, (deps.now ?? Date.now)(), !!opts.fetch);
  const commit = (await startCommit(git, repo, branch))?.sha ?? null;
  if (!commit) return { status: "no_repo", commit: null, screens: 0 };
  const stored = await readerOf(db).get("appMaps", { projectId: p.id });
  if (!opts.force && stored?.commit === commit) return { status: "same", commit, screens: 0 };
  let map;
  try {
    map = await readApp(await gitView(git, repo, commit));
  } catch (e) {
    map = { status: "error" as const, framework: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  }
  await saveMap(db, p.id, { ...map, commit }, new Date((deps.now ?? Date.now)()));
  bus.publish({ type: "project", project: p.slug });
  return { status: "read", commit, screens: map.screens?.length ?? 0 };
}

/** The read the owner asks for: the branch fetched now and read again even at the same commit. Null: no such project. */
export async function rereadMap(db: Db, slug: string, deps: MapDeps = defaults): Promise<MapReadResult | null> {
  const p = await readerOf(db).get("projects", { slug });
  return p ? readProjectMap(db, p, { force: true, fetch: true }, deps) : null;
}

/** After a PR merged into the start branch: fetch it now and read the new commit. Never throws (it runs in the background). */
export async function mapAfterMerge(db: Db, p: Project, deps: MapDeps = defaults): Promise<MapReadResult | null> {
  try {
    return await readProjectMap(db, p, { fetch: true }, deps);
  } catch (e) {
    console.log(`[mapa] ${p.slug}: no read after the merge: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** The sweep: every project whose start branch moved since its map was read. */
export async function refreshMaps(db: Db, deps: MapDeps = defaults): Promise<{ read: number; failed: number }> {
  const out = { read: 0, failed: 0 };
  for (const p of await readerOf(db).find("projects")) {
    try {
      if ((await readProjectMap(db, p, {}, deps)).status === "read") out.read++;
    } catch (e) {
      out.failed++;
      console.error(`[mapa] ${p.slug}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}
