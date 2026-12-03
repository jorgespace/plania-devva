// PLA-201: a step whose PR is open and green on GitHub, but whose delivery never went through (finish refused it:
// VERIFY_FAILED, kept as verify.failed with the commit it ran on), stayed In progress or Needs owner. The card offered
// only «Detener», so the owner merged on GitHub by hand. Now the step says so (entregaRotaOf, read by the board) and
// the owner can deliver it from the screen (entregarPr): the live run on it stops, its open questions close, the step
// moves to In review with a note, and a delivery message goes to the project's thread. From there it is the usual path
// (Ver antes y después, Aprobar merges), with the failed local check named on the card so the owner decides knowingly.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { waiveCheckInTx } from "../mcp/checks.js";
import { findProject, findTask } from "../mcp/queries.js";
import { WEB_ACTOR, webCtx, writeTx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { serviceAgent } from "../runner/events.js";
import { postMessage, projectThread } from "../runner/threads.js";
import { ST } from "../state/status.js";
import { writeVia } from "../runner/limits.js";
import { readerOf, uowOf } from "../store/port.js";
import { defineWords, say } from "../words.js";

export const ENTREGA_ROTA_WORDS = defineWords({
  es: {
    note: (check: string) => `Entregado desde la pantalla: el PR está en verde en GitHub, pero la revisión local «${check}» no pasó.`,
    body: (check: string, line: string | null) =>
      `El PR está listo y las pruebas de GitHub pasan, pero la revisión local «${check}» no pasó al entregar${line ? `: ${line}` : ""}. Míralo antes de aprobar.`,
    answered: "Entregado desde la pantalla",
    waived: (check: string) => `Entregado desde la pantalla con las pruebas de GitHub en verde y la revisión local «${check}» en rojo.`,
    notHere: "Este paso no tiene un PR en verde esperando entrega.",
    noStep: "No encontré ese paso.",
  },
  en: {
    note: (check: string) => `Delivered from the screen: the PR is green on GitHub, but the local check “${check}” failed.`,
    body: (check: string, line: string | null) =>
      `The PR is ready and GitHub's checks pass, but the local check “${check}” failed at delivery${line ? `: ${line}` : ""}. Look before you approve.`,
    answered: "Delivered from the screen",
    waived: (check: string) => `Delivered from the screen with GitHub's checks green and the local check “${check}” red.`,
    notHere: "This step has no green PR waiting to be delivered.",
    noStep: "That step was not found.",
  },
});

export type EntregaRota = { check: string; line: string | null; at: string; pr: string };
const OPEN_STEP: string[] = [ST.inProgress, ST.needsOwner];
// Ticket keys and branch names stay off the owner's screen (rule 9).
const KEY = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+(?:-\d+)?\b/g;

/** The last line of a failed check's output worth showing, without keys, cut to one line. */
export function lineOf(tail: string | null | undefined): string | null {
  const lines = (tail ?? "")
    .split("\n")
    .map((l) => l.replace(KEY, "").replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 3);
  const last = lines.at(-1);
  if (!last) return null;
  return last.length > 140 ? `${last.slice(0, 139).trimEnd()}…` : last;
}

/** The pure rule: the step is open, its PR is open with green CI, and the latest refused finish ran on that PR's head. */
export function entregaRotaOf(
  t: { status: string },
  pr: { state: string; ci: string | null; head: string | null; url: string } | null,
  failed: { name: string; tail?: string | null; head?: string | null; at: Date } | null,
): EntregaRota | null {
  if (!OPEN_STEP.includes(t.status) || !pr || !failed) return null;
  if (pr.state !== "open" || pr.ci !== "success" || !pr.head || failed.head !== pr.head) return null;
  return { check: failed.name, line: lineOf(failed.tail), at: failed.at.toISOString(), pr: pr.url };
}

/** Every step of a project the rule holds for, by task id (the board's read). */
export async function entregasRotas(db: Db, projectId: string, rows: Pick<Task, "id" | "status">[]): Promise<Map<string, EntregaRota>> {
  const out = new Map<string, EntregaRota>();
  const open = rows.filter((t) => OPEN_STEP.includes(t.status));
  if (!open.length) return out;
  const ids = open.map((t) => t.id);
  const r = readerOf(db);
  // The newest verify.failed of each step.
  const failBy = new Map<string, { taskId: string; payload: unknown; at: Date; id: number }>();
  for (const e of await r.find("events", { projectId, type: "verify.failed", taskId: ids })) {
    const had = failBy.get(e.taskId!);
    if (!had || Number(e.id) > had.id) failBy.set(e.taskId!, { taskId: e.taskId!, payload: e.payload, at: e.createdAt, id: Number(e.id) });
  }
  const fails = [...failBy.values()];
  if (!fails.length) return out;
  // Each step's PR: an open one first, then the latest updated.
  const prBy = new Map<string, { state: string; ci: string | null; head: string | null; url: string }>();
  for (const pr of (await r.find("pullRequests", { projectId, taskId: ids })).sort(
    (a, b) => Number(b.state === "open") - Number(a.state === "open") || b.updatedAt.getTime() - a.updatedAt.getTime(),
  )) {
    if (!prBy.has(pr.taskId!)) prBy.set(pr.taskId!, { state: pr.state, ci: pr.ciState, head: pr.headSha, url: pr.url });
  }
  for (const f of fails) {
    const t = open.find((x) => x.id === f.taskId);
    const pr = prBy.get(f.taskId!);
    const p = (f.payload ?? {}) as { name?: unknown; tail?: unknown; head?: unknown };
    const e = t && pr ? entregaRotaOf(t, pr, { name: String(p.name ?? "?"), tail: typeof p.tail === "string" ? p.tail : null, head: typeof p.head === "string" ? p.head : null, at: f.at }) : null;
    if (e) out.set(f.taskId!, e);
  }
  return out;
}

type Refusal = { error: string; status: 404 | 409; hint: string };

/** «Entregar así»: the owner turns a step with a green PR and a refused finish into a delivery. */
export async function entregarPr(db: Db, slug: string, key: string): Promise<{ delivered: true; key: string } | Refusal> {
  const w = say(ENTREGA_ROTA_WORDS);
  const p: Project = await findProject(db, slug);
  const t = await findTask(db, p.id, key);
  if (!t || t.kind !== "ticket") return { error: "TICKET_NOT_FOUND", status: 404, hint: w.noStep };
  const rota = (await entregasRotas(db, p.id, [t])).get(t.id);
  if (!rota) return { error: "ENTREGA_NO_APLICA", status: 409, hint: w.notHere };
  // The run working it stops: the owner took the delivery over.
  const live = await readerOf(db).find("agentRuns", { projectId: p.id, taskKey: t.key, status: ["starting", "running"] });
  if (live.length) {
    const { stopRun } = await import("../runner/runner.js");
    for (const r of live) if (!stopRun(r.id, w.answered)) await writeVia(db, (uow) => uow.update("agentRuns", { id: r.id, status: ["starting", "running"] }, { stopRequested: w.answered }), p.id);
  }
  // A question the run left (what to do with the step) is answered by this. The step's open checks were never ticked
  // (finish was refused): the owner delivering past the failed check waives them, each with that reason on record, so
  // his Aceptar is not held for them.
  await writeTx(db, p, { ...webCtx, tool: "screen.entregar_pr" }, async (tx, emit) => {
    const open = await uowOf(tx).find("checks", { taskId: t.id, done: false, waivedAt: null });
    for (const c of open) await waiveCheckInTx(tx, emit, p, { project: p.slug, key: t.key, n: c.n, reason: w.waived(rota.check) } as never, { ...webCtx, tool: "screen.entregar_pr" });
  });
  await writeTx(db, p, { ...webCtx, tool: "screen.entregar_pr" }, async (tx, emit) => {
    const uow = uowOf(tx);
    const open = await uow.update("questions", { taskId: t.id, answeredAt: null }, { answer: w.answered, answeredBy: WEB_ACTOR, answeredAt: uow.now });
    for (const q of open) await emit("question.answered", { id: t.id, key: t.key }, { question_id: q.id, answer: w.answered });
  });
  const now = await findTask(db, p.id, key);
  // The owner delivers knowingly with a check that failed: the move skips the open-checks rule (system), and is logged
  // as his (the screen's actor), with the note naming the check.
  await setTask(db, { project: p.slug, key: t.key, status: ST.inReview, version: now!.version, pr_url: rota.pr, note: w.note(rota.check) } as never, { ...webCtx, system: true, tool: "screen.entregar_pr" });
  // The delivery, as Taller would have posted it: the ticket and its PR, so Aprobar merges it.
  const taller = await serviceAgent(db, "taller", p);
  await postMessage(
    db,
    { thread: await projectThread(db, p.id), project: p },
    {
      author: { agent: taller?.slug ?? "taller", role: "taller" },
      body: w.body(rota.check, rota.line),
      links: [
        { kind: "ticket", ref: t.key, title: t.title },
        { kind: "pr", ref: rota.pr, title: `PR #${rota.pr.split("/").at(-1)}` },
      ],
    },
    { ...webCtx, tool: "screen.entregar_pr" },
  );
  return { delivered: true, key: t.key };
}
