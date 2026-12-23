// PLA-I88-17: what the owner does with one planned idea on the brief card, after the PO planned it.
//   start    «Empezar a construir»: the PLA-I49 start, on what the PO made. One ticket goes Ready; an initiative or an
//            extension has its first Backlog step (lowest phase) go Ready. A Ready ticket wakes Taller as any move does.
//   reshape  «Cambiar forma»: the owner picks another shape (one ticket, part of an open initiative, its own initiative,
//            sketch first). Plania closes what the first plan made (Won't do, with the reason), keeps the idea record
//            and empties its promoted_to, and queues a new round for that idea alone: its PO gets "Plan this idea
//            again" with the shape, and writes with brief-plan:<request>:<code>.<round>:<step>, so nothing repeats.
//            The old result becomes replaced: the idea has exactly one live result, the new round's.
//   undo     «Deshacer»: closes what the run made (its tickets, its new initiative, the idea record it made) as Won't do.
// Only what this request's writes made is ever closed: the keys come from its brief-plan request ids, never from
// the PO's line alone, so an existing initiative or another idea is never touched.
import type { Db } from "../db/client.js";
import type { BriefPlanTarget, PlanShape, Project, Task } from "../db/schema.js";
import { ST } from "../state/status.js";
import { webCtx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { writeVia } from "../runner/limits.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { PlanError, advanceRequest, parsePlanRequestId } from "./plan.js";

// What the owner reads on what the card closed or started, in the install's language.
const CARD_WORDS = defineWords({
  es: {
    undone: "Deshecho desde el brief: el dueño no quiere este plan",
    reshaped: (shape: string) => `Cambiar forma desde el brief: ahora ${shape}`,
    started: "Empezar a construir, desde el brief",
    shapes: { ticket: "un solo ticket", extend: "parte de otra iniciativa", initiative: "su propia iniciativa", sketch_first: "primero un boceto" } as Record<string, string>,
  },
  en: {
    undone: "Undone from the brief: the owner does not want this plan",
    reshaped: (shape: string) => `Change shape from the brief: now ${shape}`,
    started: "Start building, from the brief",
    shapes: { ticket: "one ticket", extend: "part of another initiative", initiative: "its own initiative", sketch_first: "a sketch first" } as Record<string, string>,
  },
});

export const RESHAPES = ["ticket", "extend", "initiative", "sketch_first"] as const;
export type Reshape = (typeof RESHAPES)[number];
type Result = BriefPlanTarget["results"][number];

const ctxOf = (tool: string) => ({ ...webCtx, tool: `screen.brief_plan_${tool}` });
const CLOSED = new Set<string>([ST.wontDo, ST.done]);
const OPEN_INITIATIVE: string[] = [ST.planning, ST.active, ST.shipping];

type Loaded = { project: Project; target: BriefPlanTarget; index: number; result: Result; round: number };

async function load(db: Db, requestId: string, code: string): Promise<Loaded> {
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new PlanError("PLAN_NOT_FOUND", 404);
  const row = await readerOf(db).get("briefPlanRequests", { id: requestId });
  if (!row) throw new PlanError("PLAN_NOT_FOUND", 404);
  const index = row.targets.findLastIndex((t) => t.codes.includes(code));
  if (index < 0) throw new PlanError("UNKNOWN_CODES", 400, { codes: [code] });
  const target = row.targets[index]!;
  if (target.state !== "done" && target.state !== "failed") throw new PlanError("PLAN_BUSY", 409, { hint: "the PO is still planning this idea" });
  const result = target.results.find((r) => r.code === code) ?? { code, status: "failed" as const, note: target.note ?? "not planned" };
  const project = await readerOf(db).get("projects", { slug: target.slug });
  if (!project) throw new PlanError("PLAN_NOT_FOUND", 404, { hint: `no project ${target.slug}` });
  return { project, target, index, result, round: target.round ?? 1 };
}

/** Every key this request's writes made for one idea, by step kind: the idea record (any round) and, for this round, the initiative and tickets. */
async function madeBy(db: Db, project: Project, requestId: string, code: string, round: number): Promise<{ idea: string | null; initiative: string | null; tickets: Set<string> }> {
  const rows = (await readerOf(db).find("writeRequests", { projectId: project.id })).filter((w) => w.requestId.startsWith(`brief-plan:${requestId}:${code}`));
  let idea: string | null = null;
  let initiative: string | null = null;
  const tickets = new Set<string>();
  for (const r of rows) {
    const id = parsePlanRequestId(r.requestId);
    const key = (r.response as { key?: unknown } | null)?.key;
    if (!id || id.code !== code || typeof key !== "string") continue;
    if (id.step === "idea") idea ??= key;
    if (id.round !== round) continue;
    if (id.step === "initiative") initiative = key;
    if (id.step.startsWith("ticket-")) tickets.add(key);
  }
  return { idea, initiative, tickets };
}

/** Closes what one round made (tickets, then its new initiative, then optionally the idea record) as Won't do. */
async function closeMade(db: Db, l: Loaded, requestId: string, code: string, reason: string, withIdea: boolean): Promise<{ closed: string[]; kept: string[]; idea: string | null }> {
  const made = await madeBy(db, l.project, requestId, code, l.round);
  const keys = new Set<string>(made.tickets);
  if (made.initiative) {
    const ini = await readerOf(db).get("tasks", { projectId: l.project.id, key: made.initiative });
    if (ini) for (const c of await readerOf(db).find("tasks", { parentId: ini.id, kind: "ticket" })) keys.add(c.key);
  }
  const order = [...keys, ...(made.initiative ? [made.initiative] : []), ...(withIdea && made.idea ? [made.idea] : [])];
  // PLA-I88-21: dropping what an idea became drops the idea too, so an idea that stays (Cambiar forma) is unlinked first.
  if (!withIdea && made.idea) {
    const idea = await readerOf(db).get("tasks", { projectId: l.project.id, key: made.idea });
    if (idea && !CLOSED.has(idea.status) && idea.promotedTo) await setTask(db, { project: l.project.slug, key: idea.key, promoted_to: null, version: idea.version } as never, ctxOf("reshape")).catch(() => undefined);
  }
  const closed: string[] = [];
  const kept: string[] = [];
  for (const key of order) {
    const row = await readerOf(db).get("tasks", { projectId: l.project.id, key });
    if (!row || CLOSED.has(row.status)) continue;
    try {
      await setTask(db, { project: l.project.slug, key, status: ST.wontDo, version: row.version, reason } as never, ctxOf("close"));
      closed.push(key);
    } catch {
      // Claimed or moved meanwhile: left as it is, and said.
      kept.push(key);
    }
  }
  return { closed, kept, idea: made.idea };
}

async function patchResult(db: Db, requestId: string, index: number, code: string, fn: (r: Result) => Result, extra?: (targets: BriefPlanTarget[]) => void): Promise<void> {
  await writeVia(db, async (uow) => {
    const row = await uow.get("briefPlanRequests", { id: requestId });
    if (!row) return;
    const targets = structuredClone(row.targets);
    const t = targets[index]!;
    const i = t.results.findIndex((r) => r.code === code);
    const before = i >= 0 ? t.results[i]! : { code, status: "failed" as const, note: t.note ?? "not planned" };
    if (i >= 0) t.results[i] = fn(before);
    else t.results.push(fn(before));
    extra?.(targets);
    const open = targets.some((x) => x.state !== "done" && x.state !== "failed");
    await uow.update("briefPlanRequests", { id: requestId }, { targets, status: open ? "open" : row.status, updatedAt: uow.now });
  });
}

export async function undoPlannedIdea(db: Db, requestId: string, code: string): Promise<{ closed: string[]; kept: string[] }> {
  const l = await load(db, requestId, code);
  if (l.result.status !== "created") throw new PlanError("IDEA_NOT_PLANNED", 409, { hint: "nothing was made for this idea" });
  const out = await closeMade(db, l, requestId, code, say(CARD_WORDS).undone, true);
  await patchResult(db, requestId, l.index, code, (r) => ({ ...r, status: "undone", note: out.closed.length ? `closed ${out.closed.join(", ")}` : "nothing left open" }));
  return { closed: out.closed, kept: out.kept };
}

export async function reshapePlannedIdea(db: Db, requestId: string, code: string, input: { shape: string; initiative?: string }): Promise<{ round: number; closed: string[]; kept: string[] }> {
  if (!(RESHAPES as readonly string[]).includes(input.shape)) throw new PlanError("INVALID_SHAPE", 400, { hint: `shape is one of ${RESHAPES.join(", ")}` });
  const shape = input.shape as Reshape;
  const l = await load(db, requestId, code);
  if (l.result.status === "undone" || l.result.status === "replaced") throw new PlanError("IDEA_NOT_PLANNED", 409, { hint: "this plan was already undone or replaced" });
  let initiative: string | undefined;
  if (shape === "extend") {
    const key = (input.initiative ?? "").trim();
    const ini = key ? await readerOf(db).get("tasks", { projectId: l.project.id, key, kind: "initiative" }) : undefined;
    if (!ini || !OPEN_INITIATIVE.includes(ini.status)) throw new PlanError("INITIATIVE_NOT_FOUND", 404, { hint: "pick an open initiative of this project" });
    initiative = ini.key;
  }
  const out = l.result.status === "created" ? await closeMade(db, l, requestId, code, say(CARD_WORDS).reshaped(say(CARD_WORDS).shapes[shape] ?? shape), false) : { closed: [], kept: [], idea: (await madeBy(db, l.project, requestId, code, l.round)).idea };
  // The idea record stays, open, with nothing promoted yet: the new round sets promoted_to.
  if (out.idea) {
    const idea = await readerOf(db).get("tasks", { projectId: l.project.id, key: out.idea });
    if (idea && !CLOSED.has(idea.status) && idea.promotedTo) await setTask(db, { project: l.project.slug, key: idea.key, promoted_to: null, version: idea.version } as never, ctxOf("reshape")).catch(() => undefined);
  }
  const row = await readerOf(db).get("briefPlanRequests", { id: requestId });
  const round = Math.max(...row!.targets.filter((t) => t.codes.includes(code)).map((t) => t.round ?? 1)) + 1;
  const hint: NonNullable<BriefPlanTarget["hint"]> = { shape: shape as PlanShape, ...(initiative ? { initiative } : {}), ...(out.idea ? { idea_key: out.idea } : {}), closed: out.closed };
  await patchResult(
    db,
    requestId,
    l.index,
    code,
    (r) => ({ ...r, status: "replaced", note: `shape changed to ${shape.replace("_", " ")}${initiative ? ` in ${initiative}` : ""}` }),
    (targets) => targets.push({ slug: l.target.slug, po_agent: "", codes: [code], round, hint, wake_run_id: null, message_id: null, state: "queued", note: null, results: [], updated_at: new Date().toISOString() }),
  );
  await advanceRequest(db, requestId);
  return { round, closed: out.closed, kept: out.kept };
}

export async function startPlannedIdea(db: Db, requestId: string, code: string): Promise<{ started: string[] }> {
  const l = await load(db, requestId, code);
  const shape = l.result.shape;
  if (l.result.status !== "created" || !shape || !["ticket", "extend", "initiative"].includes(shape)) throw new PlanError("NOTHING_TO_START", 409, { hint: "this idea has no tickets to build" });
  const keys = l.result.ticket_keys ?? [];
  const rows = keys.length ? await readerOf(db).find("tasks", { projectId: l.project.id, key: keys }) : [];
  const backlog = rows.filter((r) => r.status === ST.backlog).sort((a, b) => (a.phase ?? 999) - (b.phase ?? 999) || a.key.localeCompare(b.key, "en", { numeric: true }));
  if (!backlog.length) throw new PlanError("NOTHING_TO_START", 409, { hint: "every ticket of this plan already started or closed" });
  const first = backlog[0]!.phase;
  const pick = shape === "ticket" ? backlog.slice(0, 1) : first == null ? backlog.slice(0, 1) : backlog.filter((r) => r.phase === first);
  const started: string[] = [];
  for (const r of pick) {
    await setTask(db, { project: l.project.slug, key: r.key, status: ST.ready, version: r.version, note: say(CARD_WORDS).started } as never, ctxOf("start"));
    started.push(r.key);
  }
  await patchResult(db, requestId, l.index, code, (r) => ({ ...r, started: [...new Set([...(r.started ?? []), ...started])] }));
  return { started };
}

/** Open initiatives of a project, for «Cambiar forma» → «Ponerla en …». */
export async function openInitiatives(db: Db, slug: string): Promise<{ key: string; title: string }[]> {
  const project = await readerOf(db).get("projects", { slug });
  if (!project) return [];
  const rows = await readerOf(db).find("tasks", { projectId: project.id, kind: "initiative", status: OPEN_INITIATIVE as Task["status"][] }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 12 });
  return rows.map((t) => ({ key: t.key, title: t.title }));
}
