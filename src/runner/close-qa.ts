// PLA-I99-4: one QA walk by an agent at the close. Every QA event since 22 Nov had review: null: no per-step lane ever
// recorded a reviewer's verdict, and the module review asked the owner 11 times with nothing new to look at. The close
// (src/runner/close.ts), once its checks pass and its photos are taken, queues one QA run on the initiative: the
// project's QA seat, or the shared one when it has none. This file is what that run is told and how its report reads.
// The run gets the initiative's goal, each step's Done when list and the whole photo set (the PNG files, which it
// opens), and the branch read-only. Its findings are structured: the step, what, where. A failing verdict sends the
// step a blocking finding names back (close.ts); QA reports, the owner decides: the module review shows the photos and
// the findings (src/api/module-review.ts).
// Kept apart from close.ts so the runner reads it without importing the close's machinery.
import path from "node:path";
import type { Db } from "../db/client.js";
import { capturesDir } from "../captures/store.js";
import { readerOf } from "../store/port.js";
import { ne } from "../store/types.js";
import { ownerLanguage } from "./owner-language.js";
import { CLOSE_EV } from "./close-ready.js";
import { startBranchOf } from "./start-branch.js";
import { ST } from "../state/status.js";

export const CLOSE_QA_QUEUED = CLOSE_EV.qaQueued;
export const CLOSE_QA_REASON = "close qa";

/** One finding of the close's QA run: the step it is about (its key), what is wrong, where (a file:line or a screen). */
export type CloseFinding = { step: string | null; what: string; where: string; blocks: boolean };
export type CloseReport = { verdict: "pass" | "fail"; notes: string; findings: CloseFinding[] };

export const CLOSE_REPORT_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["pass", "fail"] },
    notes: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: { step: { type: "string" }, what: { type: "string" }, where: { type: "string" }, blocks: { type: "boolean" } },
        required: ["step", "what", "where", "blocks"],
      },
    },
  },
  required: ["verdict", "notes", "findings"],
} as const;

const str = (v: unknown, n: number): string => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** The report from the run's final text (a ```close-report block, or the structured output's JSON). A finding naming a
 *  step that is not one of these keys keeps its words with no step. A fail needs one blocking finding, else it is read as
 *  a pass with notes (a fail that names nothing to fix cannot send anything back). Null: no report. */
export function parseCloseReport(text: string | null, stepKeys: string[]): CloseReport | null {
  if (!text) return null;
  const fenced = /```close-report\s*([\s\S]*?)```/.exec(text)?.[1];
  const candidates = [fenced, text.trim(), /\{[\s\S]*\}/.exec(text)?.[0]].filter((c): c is string => !!c);
  for (const c of candidates) {
    let v: unknown;
    try {
      v = JSON.parse(c);
    } catch {
      continue;
    }
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    if (o.verdict !== "pass" && o.verdict !== "fail") continue;
    const keys = new Map(stepKeys.map((k) => [k.toUpperCase(), k]));
    const findings: CloseFinding[] = (Array.isArray(o.findings) ? o.findings : [])
      .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
      .map((f) => ({ step: keys.get(str(f.step, 40).toUpperCase()) ?? null, what: str(f.what, 600), where: str(f.where, 200), blocks: f.blocks === true }))
      .filter((f) => f.what)
      .slice(0, 20);
    const verdict = o.verdict === "fail" && findings.some((f) => f.blocks) ? "fail" : "pass";
    return { verdict, notes: str(o.notes, 1200), findings };
  }
  return null;
}

/** The close's QA run that this run id is, from its close.qa_queued event; null for any other run. */
async function queuedOf(db: Db, runId: string) {
  const rows = await readerOf(db).find("events", { type: CLOSE_QA_QUEUED });
  return rows.find((e) => e.payload.run_id === runId) ?? null;
}

type Brief = { prompt: string; model: string | null; jsonSchema: Record<string, unknown>; browser: false; appUrl: null; appCommand: null };

/** What the close's QA run is told (the runner asks for it when it starts a QA run that no lane owns). */
export async function closeQaBriefFor(db: Db, runId: string, cwd: string): Promise<Brief | null> {
  const q = await queuedOf(db, runId);
  if (!q?.taskId || !q.projectId) return null;
  const r = readerOf(db);
  const p = await r.get("projects", { id: q.projectId });
  const i = await r.get("tasks", { id: q.taskId });
  if (!p || !i) return null;
  const pl = q.payload as { commit?: string; branch?: string; still_ids?: string[]; checks?: { name: string; command: string }[] };
  const steps = await r.find("tasks", { parentId: i.id, kind: "ticket", status: ne(ST.wontDo) }, { orderBy: [{ column: "phase" }, { column: "key" }] });
  const done = steps.length ? await r.find("checks", { taskId: steps.map((s) => s.id) }, { orderBy: [{ column: "position" }] }) : [];
  const ids = pl.still_ids ?? [];
  const stills = ids.length ? await r.find("captureStills", { id: ids }) : [];
  const dir = path.join(capturesDir(), p.slug);
  const stepLines = steps.flatMap((s) => [
    `- ${s.key}: ${s.title}${s.summary ? ` (${s.summary})` : ""}`,
    ...done.filter((c) => c.taskId === s.id).map((c) => `    ${c.n}. ${c.text}`),
  ]);
  const photoLines = stills.filter((s) => s.file).map((s) => `- ${s.pageLabel} (${s.path}, ${s.viewport}): ${path.join(dir, s.file!)}`);
  const ran = pl.checks?.length ? pl.checks.map((c) => `${c.name} (\`${c.command}\`)`).join(", ") : "none marked for the close";
  const lines = [
    `You are the QA reviewer for project ${p.slug} (${p.title}), woken by Plania once for the whole initiative ${i.key}: ${i.title}. Every step of it is delivered.`,
    `Goal of the initiative: ${i.summary || i.title}`,
    `Its branch: ${pl.branch ?? "?"} at commit ${(pl.commit ?? "?").slice(0, 7)}, checked out read-only in ${cwd}. The change against the start branch: git diff origin/${startBranchOf(p.settings)}...HEAD.`,
    `Already passed on this commit by Plania: every step's own checks at its delivery, and the close's checks: ${ran}.`,
    "The steps and their Done when lists:",
    ...stepLines,
    photoLines.length ? "The whole photo set of the app on this branch (open each PNG with the Read tool and look at it):" : "There are no photos of the app for this initiative.",
    ...photoLines,
    "Walk the initiative as one piece, as its user would: does the whole do what its goal says, do the steps fit together, does each step's Done when hold on the screens and in the code? Look for what one step at a time could not show: a flow broken between two steps, a screen one step changed that another step's screen contradicts, a Done when item no screen shows.",
    "Never edit files, commit, push, open or edit a PR, or claim, start, finish or move any ticket, and never post in a thread or ask the owner: Plania records your report, sends back a step you name, and the owner decides.",
    `Each finding names one step (its key, from the list above), what is wrong and where (file:line, or the screen and the photo). blocks true only for a real defect that step must fix before the owner sees it; a preference or a small note is blocks false. Write the findings in ${ownerLanguage()}, plain and exact.`,
    'The verdict is "fail" only when at least one finding blocks; otherwise "pass", with the notes saying in one or two lines what you looked at.',
    "End your run with exactly one block, the last thing you write:",
    "```close-report",
    `{"verdict": "pass", "notes": "...", "findings": [${steps.length ? `{"step": "${steps[0]!.key}", "what": "...", "where": "...", "blocks": false}` : ""}]}`,
    "```",
  ];
  return { prompt: lines.join("\n"), model: p.settings.qa?.model ?? null, jsonSchema: CLOSE_REPORT_SCHEMA as unknown as Record<string, unknown>, browser: false, appUrl: null, appCommand: null };
}

/** PLA-I99-4: what the module review shows from the close: its photos and the QA findings, from the last close.passed. */
export type CloseShown = { still_ids: string[]; findings: CloseFinding[]; notes: string | null; qa: boolean };
export async function closeShownOf(db: Db, initiativeId: string): Promise<CloseShown | null> {
  const [row] = await readerOf(db).find("events", { taskId: initiativeId, type: CLOSE_EV.passed }, { orderBy: [{ column: "createdAt", desc: true }, { column: "id", desc: true }], limit: 1 });
  if (!row) return null;
  const pl = row.payload as { photos?: { still_ids?: string[] } | null; qa?: { findings?: CloseFinding[]; notes?: string } | null };
  return { still_ids: pl.photos?.still_ids ?? [], findings: pl.qa?.findings ?? [], notes: pl.qa?.notes ?? null, qa: !!pl.qa };
}
