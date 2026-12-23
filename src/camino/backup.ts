// PLA-I79-9: «Copia antes de migrar» that exists. Before a release that adds migrations, Plania takes a pg_dump of the
// production database on this Mac (free; the provider's own history is shown apart). This copies real customer data
// onto the laptop, so the screen says where it is, how long it is kept and how to delete it. If the dump fails, the
// release asks before merging (RELEASE_BACKUP_FAILED; the owner can publish without it).
//   where     ~/plania-backups/<project>/<env>-<YYYYMMDD-HHMM>-antes-de-publicar.dump (PLANIA_BACKUP_DIR moves it)
//   kept      the newest 5 per project, none older than 30 days; older ones are deleted on the next dump
//   how       pg_dump -Fc, credentials in the child's environment only (never on the command line, never stored)
import { spawn } from "node:child_process";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Project } from "../db/schema.js";
import { backupDir, pgDumpFor } from "../jobs/backup.js";
import { neonUri } from "./applied.js";
import { caminoKeys } from "./keys.js";
import { localDbUrl, type LocalServer } from "./local-db.js";
import type { HttpFetch } from "./providers.js";
import type { CaminoEnv } from "./types.js";

export const DUMP_KEEP = 5;
export const DUMP_DAYS = 30;
const NAME = /^[a-z0-9_-]+-\d{8}-\d{4}-antes-de-publicar\.dump$/;

export const dumpFolder = (slug: string) => path.join(backupDir(), slug);

/** Whether a release with migrations takes Plania's dump: when the owner chose it, or never said (it is the default). */
export const wantsDump = (env: CaminoEnv | null): boolean => !!env?.database?.provider && (env.database.backup === "dump" || !!env.assumed?.includes("backup"));

/** PLA-I82-29 (guided test 4): a project that releases by branch has no production a deploy migrates; the copy is
 *  taken only when its environment asked for it on purpose, not by the assumed default. */
export const dumpBeforeShip = (env: CaminoEnv | null, byBranch: boolean): boolean => wantsDump(env) && !(byBranch && env?.database?.backup !== "dump");

export type DumpOut = { ok: true; path: string; bytes: number; kept: number; removed: string[] } | { ok: false; reason: "no_access" | "no_key" | "failed"; detail?: string };
export type DumpRun = (pgDump: string, url: string, file: string) => Promise<void>;

/** pg_dump in custom format with the connection in PG* variables of the child only. */
export const runDump: DumpRun = (pgDump, url, file) =>
  new Promise((resolve, reject) => {
    const u = new URL(url);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PGHOST: u.hostname.replace(/^\[|\]$/g, ""),
      PGPORT: u.port || "5432",
      PGUSER: decodeURIComponent(u.username),
      PGPASSWORD: decodeURIComponent(u.password),
      PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")),
      ...(u.searchParams.get("sslmode") ? { PGSSLMODE: u.searchParams.get("sslmode")! } : {}),
    };
    const child = spawn(pgDump, ["--format=custom", "--no-owner", "--file", file], { stdio: ["ignore", "ignore", "pipe"], env });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += String(d)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim().split("\n").pop()?.slice(0, 200) || `pg_dump exited ${code}`))));
  });

const stamp = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;

/** Keeps the newest DUMP_KEEP dumps of the folder and none older than DUMP_DAYS. Only Plania's own files are touched. */
export async function pruneDumps(dir: string, now: Date): Promise<{ kept: number; removed: string[] }> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => NAME.test(f)).sort().reverse();
  const removed: string[] = [];
  for (const [i, f] of files.entries()) {
    const age = now.getTime() - (await stat(path.join(dir, f))).mtimeMs;
    if (i >= DUMP_KEEP || age > DUMP_DAYS * 86_400_000) {
      await rm(path.join(dir, f), { force: true });
      removed.push(f);
    }
  }
  return { kept: files.length - removed.length, removed };
}

export async function dumpBeforeRelease(p: Project, env: CaminoEnv, deps: { servers: LocalServer[]; fetch: HttpFetch; now: Date; run?: DumpRun; pgDump?: string; neonOrg?: string | null }): Promise<DumpOut> {
  const db = env.database;
  let url: string | null = null;
  if (db?.provider === "local_postgres" && db.name) url = localDbUrl(deps.servers, db.name, db.port ?? null);
  else if (db?.provider === "neon" && db.name) {
    const key = await caminoKeys().get(p.slug, "neon");
    if (!key) return { ok: false, reason: "no_key" };
    // PLA-I89-1: in the Neon organization saved with the connection.
    url = (await neonUri(deps.fetch, key, db.name, deps.neonOrg ?? null).catch(() => null))?.uri ?? null;
  }
  if (!url) return { ok: false, reason: "no_access" };
  const dir = dumpFolder(p.slug);
  const file = path.join(dir, `${env.id.replace(/[^a-z0-9_-]/gi, "-").toLowerCase()}-${stamp(deps.now)}-antes-de-publicar.dump`);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await (deps.run ?? runDump)(deps.pgDump ?? pgDumpFor(0), url, file);
    const bytes = (await stat(file)).size;
    const pr = await pruneDumps(dir, deps.now);
    return { ok: true, path: file, bytes, kept: pr.kept, removed: pr.removed };
  } catch (e) {
    await rm(file, { force: true }).catch(() => {});
    return { ok: false, reason: "failed", detail: e instanceof Error ? e.message.replace(/postgres(ql)?:\/\/\S+/g, "postgres://…").slice(0, 200) : "" };
  }
}
