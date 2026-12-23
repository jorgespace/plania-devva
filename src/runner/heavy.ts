// PLA-I73-5: the heavy-work queue's PATH entries for a Taller run (src/runner/heavy-shim.mjs does the waiting).
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { worktreeRoot } from "./worktree.js";

export const HEAVY_TOOLS = ["npm", "npx", "pnpm", "yarn"];
/** PLA-I83-7: exported for the sealed-run wall, which lets the run read this one file of Plania's checkout. */
export const SHIM = fileURLToPath(new URL("./heavy-shim.mjs", import.meta.url));

/** Heavy jobs at once on this machine: one per 3 GB above the 4 GB the system, Plania and the agents need. */
export const heavySlots = (memBytes: number = totalmem(), env: NodeJS.ProcessEnv = process.env): number =>
  Math.max(1, Number(env.PLANIA_HEAVY_SLOTS) || Math.floor((memBytes / 1024 ** 3 - 4) / 3));

/** Writes the wrappers (once) and returns the variables the run needs: its PATH first, the slots folder and count.
 * PLA-I99-8: with runId, also the folder where the wrapper notes the time it waited for a slot (heavyWaitMs reads it). */
export function heavyEnv(root: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, runId?: string): Record<string, string> {
  if (platform === "win32" || env.PLANIA_HEAVY_QUEUE === "0") return {};
  const base = path.join(root, ".plania-heavy");
  const bin = path.join(base, "bin");
  mkdirSync(bin, { recursive: true });
  for (const t of HEAVY_TOOLS) {
    const file = path.join(bin, t);
    const body = `#!/bin/sh\nexec node "${SHIM}" ${t} "$@"\n`;
    if (!existsSync(file) || readFileSync(file, "utf8") !== body) {
      writeFileSync(file, body);
      chmodSync(file, 0o755);
    }
  }
  return {
    PATH: `${bin}${path.delimiter}${env.PATH ?? ""}`,
    PLANIA_HEAVY_DIR: path.join(base, "slots"),
    PLANIA_HEAVY_SLOTS: String(heavySlots(totalmem(), env)),
    PLANIA_HEAVY_BIN: bin,
    ...(runId ? { PLANIA_HEAVY_WAITS: waitsDir(root, runId) } : {}),
  };
}

// PLA-I99-8: one queue for every heavy job on this machine. Until now only a run's own npm, npx, pnpm and yarn took a
// slot; Plania's own heavy work (the verify list inside finish, the QA lane's checks, a photo pass and its copies) ran
// beside them, so an 8 GB machine with one slot ran a build, a verify list and a photo pass at once and every piece
// got slower (a verify list took 132 to 203 s quiet, 358 to 814 s beside another build and a photo pass). Plania's
// own work takes a slot from the same folder the wrapper uses (src/runner/heavy-shim.mjs), the same way: a slot is a
// folder made with mkdir, holding the pid; a dead holder's slot, or one older than a day, is freed.
export type HeavyQueue = { acquire(onWait?: () => void): Promise<() => void> };

const SLOT_POLL_MS = 2_000;
const DAY_MS = 24 * 3600_000;
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const slotsDir = (root: string): string => path.join(root, ".plania-heavy", "slots");

/** The queue on a slots folder, shared with every run's wrapper on this machine. */
export function fileQueue(dir: string, slots: number, deps: { sleep?: (ms: number) => Promise<void>; pollMs?: number } = {}): HeavyQueue {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const tryTake = (): string | null => {
    mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= Math.max(1, slots); i++) {
      const slot = path.join(dir, `slot-${i}`);
      try {
        mkdirSync(slot);
        writeFileSync(path.join(slot, "pid"), String(process.pid));
        return slot;
      } catch {
        try {
          const pid = Number(readFileSync(path.join(slot, "pid"), "utf8"));
          if ((pid && !alive(pid)) || Date.now() - statSync(slot).mtimeMs > DAY_MS) rmSync(slot, { recursive: true, force: true });
        } catch {
          /* raced with its release, or its pid is not written yet */
        }
      }
    }
    return null;
  };
  return {
    async acquire(onWait) {
      let told = false;
      for (;;) {
        const slot = tryTake();
        if (slot) {
          let freed = false;
          return () => {
            if (freed) return;
            freed = true;
            rmSync(slot, { recursive: true, force: true });
          };
        }
        if (!told) {
          told = true;
          onWait?.();
        }
        await sleep(deps.pollMs ?? SLOT_POLL_MS);
      }
    },
  };
}

const NO_QUEUE: HeavyQueue = { acquire: async () => () => undefined };
/** The machine's queue: the slots folder under the worktrees root, as many slots as heavySlots says. Off where the
 * wrapper is off (Windows, PLANIA_HEAVY_QUEUE=0). */
export function heavyQueue(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): HeavyQueue {
  if (platform === "win32" || env.PLANIA_HEAVY_QUEUE === "0") return NO_QUEUE;
  return fileQueue(slotsDir(worktreeRoot(env)), heavySlots(totalmem(), env));
}

/** Runs fn holding one heavy slot of queue (the machine's by default; tests inject theirs). */
export async function inHeavySlot<T>(fn: () => Promise<T>, queue: HeavyQueue = heavyQueue()): Promise<T> {
  const release = await queue.acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}

// PLA-I99-8: the time a run's own heavy command waited for a slot is not the run's: the wrapper notes each wait in the
// run's folder (one file per waiting process: its start, and its end once it got a slot), and the runner's limit timer
// adds it, like the time inside finish (src/runner/verify-credit.ts). Two commands waiting at once count once.
export const waitsDir = (root: string, runId: string): string => path.join(slotsDir(root), "waits", runId);

export function heavyWaitMs(dir: string, now: () => number = Date.now): number {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return 0;
  }
  const spans: [number, number][] = [];
  for (const f of files) {
    try {
      const [a, b] = readFileSync(path.join(dir, f), "utf8").trim().split(/\s+/).map(Number);
      if (!a || !Number.isFinite(a)) continue;
      // Still waiting while its process lives; a waiter that died stopped waiting when its file last changed.
      const pid = Number(f);
      const end = b && Number.isFinite(b) ? b : pid && alive(pid) ? now() : statSync(path.join(dir, f)).mtimeMs;
      if (end > a) spans.push([a, end]);
    } catch {
      /* half written */
    }
  }
  spans.sort((x, y) => x[0] - y[0]);
  let ms = 0;
  let cur: [number, number] | null = null;
  for (const s of spans) {
    if (cur && s[0] <= cur[1]) cur[1] = Math.max(cur[1], s[1]);
    else {
      if (cur) ms += cur[1] - cur[0];
      cur = [s[0], s[1]];
    }
  }
  return ms + (cur ? cur[1] - cur[0] : 0);
}

/** The run ended: its notes are no longer needed. */
export function dropHeavyWaits(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}
