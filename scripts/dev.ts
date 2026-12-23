// The Plania server: it runs on this machine only.
// Serves /mcp, the API and the built SPA (dist/ui) from one process.
//   pnpm start            → port 3737, the launchd service
//   pnpm dev:api          → port 3738, behind Vite's dev proxy
// Bound to 127.0.0.1 so nothing outside this machine can reach it.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { app } from "../src/app.js";
import { startJobs } from "../src/jobs/index.js";
import { withDb } from "../src/db/client.js";
import { loadOwnerName } from "../src/owner.js";
import { loadInstallState } from "../src/install-state.js";
import { startupProblem } from "../src/install/connect.js";
import { sweepOrphans } from "../src/runner/runner.js";
import { healthUi, readUiBuild, rebuildReason } from "../src/ui-build.js";
import { reapOrphans } from "../src/captures/prueba.js";
import { endLooks, reapLooks, stopAllLooks, sweepLooks } from "../src/captures/look.js";
import { onRunEnd } from "../src/runner/run-end.js";
import { reconcileCopias } from "../src/maquinas/copias.js";
import { drainOnParentRequest, exitAfterDrain, setHttpServer } from "../src/ops/shutdown.js";
import { GOOD_AFTER_MS, lastGoodFile, recordsGoodStart, writeLastGood } from "../src/ops/last-good.js";
import { isPackage, readRelease } from "../src/release.js";
import { kitSync } from "./kit.js";

const { values } = parseArgs({ options: { port: { type: "string", default: "3737" } }, strict: false });
const port = Number(values.port);
const hostname = "127.0.0.1";

const distDir = path.resolve(import.meta.dirname, "../dist/ui");
const indexPath = path.join(distDir, "index.html");
const repoDir = path.resolve(import.meta.dirname, "..");

// PLA-I2-1: before anything is served, the devva engine must answer with this machine's token (the store has no
// migrations to check). Otherwise one sentence and exit, instead of failing on first use.
const dbProblem = await startupProblem(process.env);
if (dbProblem) {
  console.error(dbProblem);
  process.exit(1);
}

// PLA-I46-1: a restart is a deploy. dist/ui used to be rebuilt only by a manual `pnpm build`, so a
// restart on a newer HEAD kept serving the old bundle. Rebuild here when the stamp is not HEAD.
// Only for the launchd server (3737); the dev API behind Vite never serves dist/ui.
if ((port === 3737 && process.env.PLANIA_UI_BUILD !== "0") || process.env.PLANIA_UI_BUILD === "1") {
  // PLA-I2-17: null in a release package, which serves its dist/ui as shipped.
  const reason = rebuildReason(repoDir, distDir);
  if (reason) {
    console.log(`[ui] rebuilding dist/ui: ${reason}`);
    try {
      execFileSync(process.execPath, [path.join(repoDir, "node_modules/vite/bin/vite.js"), "build"], {
        cwd: repoDir,
        stdio: "inherit",
        timeout: 5 * 60_000,
      });
      console.log(`[ui] built ${readUiBuild(distDir)?.commit?.slice(0, 7) ?? "unknown"}`);
    } catch (e) {
      console.log(`[ui] build failed, serving the previous dist/ui: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// The store is devva (deploy/devva/README.md). It is opened before anything asks for it: boot replays its log
// and brings its projection level, so the server never answers from a store that is behind.
const { openStore } = await import("../src/store/open.js");
const store = await openStore();
console.log(`[store] devva: ${store.commits} commits replayed, ${store.recovered.repaired} projection records written to catch up`);

const server = new Hono();
// Which commit the screen is on, for a check after a deploy (no auth: it names a commit, nothing else).
server.get("/health/ui", (c) => {
  c.header("Cache-Control", "no-store");
  // PLA-I2-17: and which release (the package manifest, or package.json and HEAD in a checkout).
  return c.json(healthUi(repoDir, distDir));
});
server.route("/", app);

// Hashed build assets can be cached forever; index.html must always be fresh.
server.use(
  "/assets/*",
  serveStatic({
    root: path.relative(process.cwd(), distDir),
    onFound: (_path, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
  }),
);

// The few unhashed files from ui/public: the manifest and service worker must be re-checked on
// every load so updates reach installed apps; icons can sit in a cache for a day.
const publicFiles = (cacheControl: string) =>
  serveStatic({ root: path.relative(process.cwd(), distDir), onFound: (_path, c) => c.header("Cache-Control", cacheControl) });
server.get("/sw.js", publicFiles("no-cache"));
server.get("/manifest.webmanifest", publicFiles("no-cache"));
for (const p of ["/icons/*", "/favicon.svg", "/favicon-16.png", "/favicon-32.png", "/apple-touch-icon.png"]) {
  server.get(p, publicFiles("public, max-age=86400"));
}

// SPA fallback: any other GET that no route claimed gets index.html, except API and MCP paths.
server.get("*", (c) => {
  if (c.req.path.startsWith("/api/") || c.req.path === "/mcp") return c.notFound();
  if (!existsSync(indexPath)) return c.text("UI not built. Run: pnpm build", 503);
  c.header("Cache-Control", "no-cache");
  return c.html(readFileSync(indexPath, "utf8"));
});

const http = serve({ fetch: server.fetch, port, hostname }, () => console.log(`plania on http://localhost:${port}`));
// PLA-111 (F-39): a restart lets the requests in flight finish before the process exits.
setHttpServer(http as never);
// PLA-I2-9: still up after a while: this commit (or version) is the one a failed restart goes back to.
if (recordsGoodStart(port)) {
  setTimeout(() => {
    try {
      const r = readRelease(repoDir);
      writeLastGood(lastGoodFile(), { commit: r.commit, version: r.version, packaged: isPackage(repoDir), root: repoDir, at: new Date().toISOString() });
    } catch (e) {
      console.log(`[restart] last good start not recorded: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, GOOD_AFTER_MS).unref();
}
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(sig, () => exitAfterDrain(sig === "SIGINT" ? 130 : 143));
// PLA-I105-1: the builders' look copies stop with the server (reapLooks releases what is left at the next start).
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(sig, () => stopAllLooks());
// PLA-I2-19: under the Windows service the supervisor asks over IPC (no signals on Windows).
drainOnParentRequest();

// PLA-I2-14: the owner's display name, read once at start (setOwnerName keeps it current after that).
void withDb((db) => loadOwnerName(db)).catch((e) => console.log(`[owner] name not loaded: ${e instanceof Error ? e.message : String(e)}`));

// PLA-I2-2: the password, tokens, time zone and wakes the first-start screen stored. Read before the jobs start,
// since an install made by first start has wakes on with PLANIA_JOBS unset.
await withDb((db) => loadInstallState(db)).catch((e) => console.log(`[install] state not loaded: ${e instanceof Error ? e.message : String(e)}`));

// PLA-152 (guided test 3): the agents read their role prompts from the live `Prompt: <role>` docs, which only a
// kit sync writes. Deploys by git pull + restart never ran it, so merged kit/roles changes sat two weeks without
// reaching a run. Each start syncs the repo's prompts (drift-safe: a doc the owner edited in Plania is left alone
// and named). Only the real service (jobs on): a dev server on another branch must not push unmerged prompts.
// PLANIA_KIT_SYNC=0 turns it off.
if (process.env.PLANIA_KIT_SYNC !== "0" && process.env.PLANIA_JOBS !== "0") {
  void withDb((db) => kitSync(db))
    .then((r) => {
      if (r.written.length) console.log(`[kit] prompts synced: ${r.written.join(", ")}`);
      if (r.drift.length) console.log(`[kit] left alone, edited in Plania since the last sync: ${r.drift.join(", ")} (pnpm kit:status)`);
    })
    .catch((e) => console.log(`[kit] sync failed: ${e instanceof Error ? e.message : String(e)}`));
}

// Background jobs (lease warnings, legacy card archiving, later the pollers). PLANIA_JOBS=0 turns them off.
if (process.env.PLANIA_JOBS !== "0") startJobs();

// PLANIA_SEARCH=devva: the search tool, on a devva vector lobe with embeddings from SEXTANT_URL.
// An unreachable embedder is logged; the server runs on without search.
if (process.env.PLANIA_SEARCH === "devva") {
  const { startSearch } = await import("../src/search/service.js");
  const { makeDb } = await import("../src/db/client.js");
  void startSearch(makeDb().db).catch((e) => console.log(`[search] off: ${e instanceof Error ? e.message : String(e)}`));
}

// PLA-I29-2: runs left "running" by an earlier server are stopped and closed (fail: orphaned).
if (process.env.PLANIA_JOBS !== "0") {
  void withDb((db) => sweepOrphans(db))
    .then((n) => n > 0 && console.log(`[runner] swept ${n} orphaned run(s)`))
    .catch((e) => console.log(`[runner] orphan sweep failed: ${e instanceof Error ? e.message : String(e)}`));
}

// PLA-I105-1: a builder's look an earlier server left on is stopped and its port released.
void withDb((db) => reapLooks(db))
  .then((n) => n > 0 && console.log(`[look] stopped ${n} look cop${n === 1 ? "y" : "ies"} left by an earlier server`))
  .catch((e) => console.log(`[look] orphan reap failed: ${e instanceof Error ? e.message : String(e)}`));

// A run that ends takes its look copy with it (process, port, database).
onRunEnd((db, sessions) => endLooks(db, sessions));
// A look nobody used for the idle time (a session that is not a run never ends for Plania) is stopped, every minute.
setInterval(() => void withDb((db) => sweepLooks(db)).catch(() => undefined), 60_000).unref();

// PLA-I46-8: a test copy an earlier server left on (Encenderla) is stopped and its footprint released.
void withDb((db) => reapOrphans(db))
  .then((n) => n > 0 && console.log(`[prueba] stopped ${n} test cop${n === 1 ? "y" : "ies"} left by an earlier server`))
  .catch((e) => console.log(`[prueba] orphan reap failed: ${e instanceof Error ? e.message : String(e)}`))
  // PLA-I72-1: the initiative copies it had on are listed again, off, with their base and worktree kept.
  .then(() => withDb((db) => reconcileCopias(db)))
  .then((n) => n && n > 0 && console.log(`[prueba] ${n} initiative cop${n === 1 ? "y" : "ies"} listed again, off`))
  .catch(() => undefined);
