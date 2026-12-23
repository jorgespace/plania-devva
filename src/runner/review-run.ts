/* oxlint-disable plania/write-through-writetx -- review_checks and review_catches are not tasks (see
   review-proposals.ts); the lesson a check retires is written in the same write, as lessons.ts does. What the
   step's card needs is written as a ticket event by the caller (recordEvent in src/mcp/agent-surface.ts). */
// PLA-I104-4: checks run on every step, and the lesson retires.
//   plania_step. finish runs the project's active Plania-side checks in the step's folder after the verify list, each
//   with its own time limit. Exit 0 is «passed»; any other exit is «caught»: the step goes back to the same run with
//   the check's message and the failing lines, like a verify failure. Every run writes a catch row.
//   A check that cannot start (the command is not there, it ran out of time, the folder is gone) is the machine's
//   failure, as PLA-308: no catch, no send-back, only a line for the run's report.
//   product_test. The test lives in the product and runs with the verify list. A catch is counted when the failing
//   output names the check's test file; a pass when the list passed and that file exists. Otherwise nothing is counted.
//   photo. Never runs here and never holds the owner's «Aceptar»: it only holds the automatic accept (photoHoldOf).
//   Lesson. After a check's first run its source lesson retires by itself; if the check later goes off (turnOff) the
//   lesson is active again.
import { existsSync } from "node:fs";
import path from "node:path";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import type { Db } from "../db/client.js";
import type { ReviewCheck } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import type { NewRow } from "../store/types.js";
import { defineWords, say } from "../words.js";
import { writeVia } from "./limits.js";
import { cwdGone, tailOf, type VerifyOutcome } from "./verify.js";

export const CATCH_LINES = 1500;
// 126: found but not executable. 127: command not found. null: never started, or killed at its time limit.
const NOT_STARTED = new Set<number | null>([126, 127, null]);

export type StepCheckRun = { id: string; catch?: string; name: string; outcome: "caught" | "passed" | "machine"; message: string; lines: string; duration_s: number; why?: string };
export type StepChecksOpts = { exec?: Exec; env?: Record<string, string>; exists?: (p: string) => boolean; taskKey: string; agent?: string | null; now?: () => Date };

const activeOf = (db: Db, projectId: string, runsOn: ReviewCheck["runsOn"]) =>
  readerOf(db).find("reviewChecks", { projectId, state: "active", runsOn }, { orderBy: [{ column: "createdAt" }] });

/** A catch row, and what the first run of a check does: its source lesson retires by itself. */
async function record(db: Db, c: ReviewCheck, outcome: "caught" | "passed", detail: string | null, o: { taskKey: string; agent?: string | null }, now: Date): Promise<string> {
  return writeVia(
    db,
    async (uow) => {
      const row = await uow.insert("reviewCatches", { checkId: c.id, projectId: c.projectId, taskKey: o.taskKey, agent: o.agent ?? null, outcome, detail: detail ? detail.slice(-CATCH_LINES) : null, createdAt: now });
      const [first] = await uow.update("reviewChecks", { id: c.id, firstRunAt: null }, { firstRunAt: now, updatedAt: now });
      if (first && c.lessonId) await uow.update("lessons", { id: c.lessonId, state: "active" }, { state: "retired", checkId: c.id, decidedAt: now, updatedAt: now });
      return row.id;
    },
    c.projectId,
  );
}

/** The project's active Plania-side checks, run in order in the step's folder. All of them run: each catch is its own. */
export async function runStepChecks(db: Db, p: { id: string }, cwd: string, o: StepChecksOpts): Promise<StepCheckRun[]> {
  const list = await activeOf(db, p.id, "plania_step");
  const exec = o.exec ?? shellExec;
  const exists = o.exists ?? existsSync;
  const out: StepCheckRun[] = [];
  for (const c of list) {
    if (!c.command) continue;
    const started = Date.now();
    const now = (o.now ?? (() => new Date()))();
    let r: { code: number | null; stdout: string; stderr: string };
    try {
      r = await exec(c.command, { cwd, timeoutMs: c.timeoutS * 1000, env: checkoutEnv(o.env ?? {}) });
    } catch (e) {
      r = { code: null, stdout: "", stderr: String((e as Error).message ?? e) };
    }
    const duration_s = Math.round((Date.now() - started) / 1000);
    const base = { id: c.id, name: c.name, message: c.message, duration_s };
    if (NOT_STARTED.has(r.code) || cwdGone(cwd, exists)) {
      // The machine's failure, not the step's: nothing is counted and the step is not sent back.
      out.push({ ...base, outcome: "machine", lines: "", why: r.code === null ? "did not start or ran out of time" : `exit ${r.code}: the command is not there` });
      continue;
    }
    if (r.code === 0) {
      await record(db, c, "passed", null, o, now);
      out.push({ ...base, outcome: "passed", lines: "" });
      continue;
    }
    const lines = tailOf(`${r.stdout}\n${r.stderr}`, Object.values(o.env ?? {}));
    const id = await record(db, c, "caught", lines, o, now);
    out.push({ ...base, catch: id, outcome: "caught", lines });
  }
  return out;
}

/** product_test: what the verify list's outcome says about the checks whose test lives in the product. A failing
 *  output that names the file is a catch; a list that passed with the file there is a pass; anything else counts
 *  nothing. Returns the names counted as caught. */
export async function countProductTests(db: Db, p: { id: string }, cwd: string, ran: Pick<VerifyOutcome, "ok" | "tail" | "missing_cwd">[], o: { taskKey: string; agent?: string | null; exists?: (p: string) => boolean; now?: () => Date }): Promise<string[]> {
  const list = (await activeOf(db, p.id, "product_test")).filter((c) => c.testFile);
  if (list.length === 0 || ran.length === 0) return [];
  const exists = o.exists ?? existsSync;
  const failed = ran.find((v) => !v.ok);
  if (failed?.missing_cwd) return [];
  const now = (o.now ?? (() => new Date()))();
  const caught: string[] = [];
  for (const c of list) {
    const file = c.testFile!;
    if (failed) {
      // The file's own path, or its name where the runner prints only that.
      if (!failed.tail.includes(file) && !failed.tail.includes(path.basename(file))) continue;
      const lines = failed.tail.split("\n").filter((l) => l.includes(path.basename(file))).slice(0, 12).join("\n") || failed.tail;
      await record(db, c, "caught", lines, o, now);
      caught.push(c.name);
    } else if (exists(path.join(cwd, file))) {
      await record(db, c, "passed", null, o, now);
    }
  }
  return caught;
}

/** A check goes off (the owner's «Apagarla», or by itself when noisy): the lesson it retired is active again. */
export async function turnOff(db: Db, checkId: string, reason: "noisy" | "owner", now: Date = new Date()): Promise<ReviewCheck | null> {
  return writeVia(db, async (uow) => {
    const [c] = await uow.update("reviewChecks", { id: checkId, state: "active" }, { state: "off", offReason: reason, decidedAt: now, updatedAt: now });
    if (!c) return null;
    if (c.lessonId) await uow.update("lessons", { id: c.lessonId, state: "retired", checkId: c.id }, { state: "active", decidedAt: now, lastConfirmedAt: now, updatedAt: now });
    return c;
  });
}

/** The owner turns an off check on again (PLA-I104-5): the lesson it had retired steps back, and its noise count
 *  starts over (approvedAt is the mark the count reads from). */
export async function turnOn(db: Db, checkId: string, fields: Partial<NewRow<"reviewChecks">> = {}, now: Date = new Date()): Promise<ReviewCheck | null> {
  return writeVia(db, async (uow) => {
    const [c] = await uow.update("reviewChecks", { id: checkId, state: "off" }, { ...fields, state: "active", offReason: null, fix: null, approvedAt: now, decidedAt: now, updatedAt: now });
    if (!c) return null;
    if (c.lessonId && c.firstRunAt) await uow.update("lessons", { id: c.lessonId, state: "active", checkId: c.id }, { state: "retired", decidedAt: now, updatedAt: now });
    return c;
  });
}

/** The owner retires a check for good: nothing guards its lesson any more, so the lesson is active again. */
export async function retire(db: Db, checkId: string, now: Date = new Date()): Promise<ReviewCheck | null> {
  return writeVia(db, async (uow) => {
    const [c] = await uow.update("reviewChecks", { id: checkId, state: ["active", "off"] }, { state: "retired", fix: null, decidedAt: now, updatedAt: now });
    if (!c) return null;
    if (c.lessonId) await uow.update("lessons", { id: c.lessonId, state: "retired", checkId: c.id }, { state: "active", decidedAt: now, lastConfirmedAt: now, updatedAt: now });
    return c;
  });
}

// ---- photo

export const PHOTO_CHECK_WORDS = defineWords({
  es: { hold: (what: string) => `Una revisión por foto pide que la mires tú: ${what}` },
  en: { hold: (what: string) => `A photo check asks you to look at it yourself: ${what}` },
});

/** A project's active photo checks as one line for the automatic accept (Decision.photos_note, PLA-328). It is never
 *  a hold on the owner's own «Aceptar». Null when the project has none. */
export async function photoHoldOf(db: Db, projectId: string): Promise<string | null> {
  const list = await activeOf(db, projectId, "photo");
  if (list.length === 0) return null;
  return say(PHOTO_CHECK_WORDS).hold(list.map((c) => c.what.replace(/\.$/, "")).join("; ")).slice(0, 300);
}
