import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { Db } from "../db/client.js";
import type { Finding } from "../mcp/audit.js";
import type { Q } from "../mcp/tx.js";
import { writeVia } from "../runner/limits.js";
import { DevvaStore, type DevvaOptions } from "../store/devva.js";
import { storeOfHandle } from "../store/handles.js";
import { readerOf } from "../store/port.js";
import type { Job } from "./index.js";
import { pgToolFor } from "../lib/pg-bin.js";
import { screenTz } from "../locale.js";

// The nightly backup: once per local day after 03:00 (PLANIA_TZ), the store's commit log as gzipped text in
// ~/plania-backups/plania-<YYYYMMDD>.devva.jsonl.gz. A dump only counts after it has been loaded into a
// throwaway store and compared row by row with the live one. Keeps the last KEEP daily dumps; anything
// else in the folder is never touched. The last run lives in machine_state (key "backup"), so
// GET /api/machine and the audit can tell when it failed or went stale.
//
// Two more things ride on the same run. The projection is compared with the log and put right (it should
// never need it). And, when PLANIA_DEVVA_DUMP_DIR names the host folder the engine's meta/dumps is mounted
// on, the engine writes its own export there (plania_<YYYYMMDD>.jsonl: every lobe with its declarations,
// the file `LOAD FROM` reads into an empty engine); the last KEEP of those are kept too. Without that
// folder plania could not remove old exports, so it asks for none.

export const KEEP = 14;
export const STALE_MS = 48 * 3600_000;
const AFTER_HOUR = 3;
const STATE_KEY = "backup";
const DAILY = /^plania-(\d{8})\.devva\.jsonl\.gz$/;
const ENGINE_DAILY = /^plania_(\d{8})\.jsonl$/;

export type BackupState = {
  at: string | null; // last success
  path: string | null;
  bytes: number | null;
  day: string | null; // local YYYY-MM-DD of the last success
  error: string | null; // last attempt's error, null once one succeeds
  attempted_at: string | null;
  engine_dump: string | null; // the engine's own export of that day, when one was asked for
  projection_repaired: number | null; // projection records the nightly comparison had to rewrite
};
const EMPTY: BackupState = { at: null, path: null, bytes: null, day: null, error: null, attempted_at: null, engine_dump: null, projection_repaired: null };

export type BackupDeps = {
  dir?: string;
  tz?: string;
  // The host folder the engine's meta/dumps is mounted on. Default PLANIA_DEVVA_DUMP_DIR; unset, no engine export.
  engineDumpDir?: string;
};

export function backupDir(): string {
  return process.env.PLANIA_BACKUP_DIR || path.join(homedir(), "plania-backups");
}

// PLA-I2-12: the pg_dump the machine check looks for. Plania's own backup is the store's log, not pg_dump; the
// projects' test copies of their own Postgres databases use it (src/captures/prueba.ts).
// PLA-I2-4: the lookup is shared with psql and the test copies (src/lib/pg-bin.ts): PLANIA_PG_BIN, the server's
// major on macOS and Linux, PATH, then the usual folders.
export function pgDumpFor(major: number, env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync, listDir?: (dir: string) => string[]): string {
  const bin = env.PLANIA_PG_BIN?.trim();
  if (bin && /pg_dump(.exe)?$/i.test(path.basename(bin))) return bin;
  return pgToolFor("pg_dump", major, { env, exists, listDir });
}

// Local date and hour in the screen's time zone.
function localParts(now: Date, tz: string): { day: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export async function backupState(db: Q): Promise<BackupState> {
  const row = await readerOf(db).get("machineState", { key: STATE_KEY });
  return { ...EMPTY, ...(row?.value as Partial<BackupState> | undefined) };
}

// The machine_state row written whole; machine state belongs to no project.
async function saveState(db: Q, value: BackupState): Promise<void> {
  await writeVia(db, async (uow) => {
    if (await uow.get("machineState", { key: STATE_KEY })) await uow.update("machineState", { key: STATE_KEY }, { value, updatedAt: uow.now });
    else await uow.insert("machineState", { key: STATE_KEY, value });
  });
}

// Deletes daily dumps beyond the newest KEEP; anything else in the folder stays.
export async function prune(dir: string, keep = KEEP, pattern: RegExp = DAILY): Promise<string[]> {
  const daily = (await readdir(dir)).filter((f) => pattern.test(f)).sort();
  const old = daily.slice(0, Math.max(0, daily.length - keep));
  for (const f of old) await rm(path.join(dir, f), { force: true });
  return old;
}

// How many times the log and the rows are read again when a write lands between the two reads.
const STILL_TRIES = 8;

// The log as text and the store's rows, both as of the same commit. The server keeps writing while the job runs (the
// jobs alone write every minute), so the rows are read right after the log and kept only when the store still stood
// at the commit the dump ends on. The store's rows change in the same step as its commit count (DevvaStore.fold).
async function dumpWithRows(live: DevvaStore): Promise<{ text: string; rows: Map<string, string> }> {
  for (let attempt = 1; ; attempt++) {
    const text = await live.dump();
    const dumped = (JSON.parse(text.slice(0, text.indexOf("\n"))) as { commits: number }).commits;
    const at = live.commits;
    const rows = await live.fingerprint();
    if (at === dumped && live.commits === dumped) return { text, rows };
    if (attempt >= STILL_TRIES) throw new Error(`restore drill: the store was written to on each of ${STILL_TRIES} reads`);
  }
}

// The dump, written only after the restore drill agrees with the live store as it stood at the dump's last commit.
// PLA-01: it used to compare with the live store after the drill, which had moved on by then: on a running server
// every nightly dump failed with «restore drill: N rows differ from the live store».
async function dumpChecked(live: DevvaStore, file: string): Promise<void> {
  const { text, rows: a } = await dumpWithRows(live);
  const drill = await DevvaStore.open({ prefix: `drill_${process.pid}_${Date.now().toString(36)}` });
  try {
    await drill.restore(text);
    const b = await drill.fingerprint();
    const differing = [...a].filter(([k, v]) => b.get(k) !== v).length + [...b.keys()].filter((k) => !a.has(k)).length;
    if (differing > 0) throw new Error(`restore drill: ${differing} rows differ from the live store`);
  } finally {
    await drill.purge();
    drill.close();
  }
  await writeFile(file, gzipSync(text));
}

// PLA-I2-8: the update's backup (src/update/), taken by the update command while the server may still be running.
// The command opens a store of its own on the live lobes, read fresh from the engine, and makes the same checked dump
// as the nightly job. A write the server commits between that read and the dump makes the drill differ; the store is
// then read again and the dump tried again.
export async function dumpStore(opts: DevvaOptions, file: string, tries = 3): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const live = await DevvaStore.open(opts);
    try {
      await dumpChecked(live, file);
      return;
    } catch (e) {
      await rm(file, { force: true });
      if (attempt >= tries || !(e instanceof Error && e.message.startsWith("restore drill: "))) throw e;
    } finally {
      live.close();
    }
  }
}

// One tick: dumps when today's dump is still missing and it is past 03:00 local time.
export async function runBackup(db: Db, now: Date, deps: BackupDeps = {}): Promise<{ dumped: number; pruned: number; failed: number }> {
  const tz = deps.tz ?? screenTz();
  const { day, hour } = localParts(now, tz);
  const state = await backupState(db);
  if (hour < AFTER_HOUR || state.day === day) return { dumped: 0, pruned: 0, failed: 0 };

  const dir = deps.dir ?? backupDir();
  const live = storeOfHandle(db)?.store;
  const file = path.join(dir, `plania-${day.replaceAll("-", "")}.devva.jsonl.gz`);
  const tmp = `${file}.partial`;
  try {
    await mkdir(dir, { recursive: true });
    if (!(live instanceof DevvaStore)) throw new Error("the store has no dump");
    await dumpChecked(live, tmp);
    await rename(tmp, file);
    const { size } = await stat(file);
    const pruned = await prune(dir);
    // The dump above is good from here on; what follows is recorded beside it and never undoes it.
    let error: string | null = null;
    let engineDump: string | null = null;
    let repaired: number | null = null;
    try {
      repaired = await live.verify();
      const engineDir = deps.engineDumpDir ?? process.env.PLANIA_DEVVA_DUMP_DIR;
      if (engineDir) {
        const name = `plania_${day.replaceAll("-", "")}`;
        await live.engineDump(name).catch((e) => {
          if (!/already exists/.test(e instanceof Error ? e.message : "")) throw e;
        });
        engineDump = path.join(engineDir, `${name}.jsonl`);
        await stat(engineDump); // the folder is the engine's only if the file shows up in it
        await prune(engineDir, KEEP, ENGINE_DAILY);
      }
    } catch (e) {
      error = `after the dump: ${e instanceof Error ? e.message : String(e)}`;
    }
    await saveState(db, { at: now.toISOString(), path: file, bytes: size, day, error, attempted_at: now.toISOString(), engine_dump: error ? null : engineDump, projection_repaired: repaired });
    return { dumped: 1, pruned: pruned.length, failed: error ? 1 : 0 };
  } catch (e) {
    await rm(tmp, { force: true });
    await saveState(db, { ...state, error: e instanceof Error ? e.message : String(e), attempted_at: now.toISOString() });
    return { dumped: 0, pruned: 0, failed: 1 };
  }
}

// What GET /api/machine shows: the last good dump, and the last error when the latest attempt failed.
export async function backupStatus(db: Q) {
  const s = await backupState(db);
  return { at: s.at, path: s.path, bytes: s.bytes, error: s.error, attempted_at: s.attempted_at, engine_dump: s.engine_dump };
}

// The audit's word on it (project null, served with the machine's findings): no dump in 48 h.
// Nothing until the job has tried once, so a fresh install is quiet until its first night.
export function backupFindings(s: Pick<BackupState, "at" | "error" | "attempted_at">, now = new Date()): Finding[] {
  if (!s.attempted_at) return [];
  if (s.at && now.getTime() - new Date(s.at).getTime() <= STALE_MS) return [];
  const detail = s.at ? `last backup ${s.at}, more than 48 h ago` : "no backup recorded yet";
  return [{ code: "BACKUP_STALE", key: null, detail: s.error ? `${detail}; last attempt failed: ${s.error}` : detail, fix_hint: "check the devva engine and ~/plania-backups; the backup job retries every hour" }];
}

export const backupJob: Job = {
  name: "backup",
  intervalMs: 60 * 60 * 1000,
  runOnce: (db, now) => runBackup(db, now),
};
