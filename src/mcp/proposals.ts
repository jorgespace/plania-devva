// PLA-I36-7/8 (protocol 2.19): `propose`, a PO's proposal as data in its project thread.
//   kind choice  2 to 6 options, each with label, effect and cost {tickets, days, tokens, delays}; the recommended
//                one with recommended_reason; combinable lists the option sets the owner may pick together ([[1, 2]]).
//   kind plan    the answer to one of the owner's orders (order: its key): what the PO understood, the steps (each with
//                what done means and its work_type) and the total cost. When the project approves plans
//                (settings.plan_approval) nothing is made until someone presses "Sí, empiecen" in Te toca; then
//                Plania makes one Ready ticket per step. Without approval the tickets are made now and the plan
//                shows as information.
//   PLA-I46-11, a plan for a leg (leg: the initiative's key, or found from the order's «title»): at most 4 steps,
//                up to 3 closed questions {text, options (2 to 4), suggested (0-based)}, and the check list (exactly
//                3 things to verify). It always waits for the owner (Aprobar el plan / Cambiar algo / Después on the
//                floor), whatever the project's switch says; accepting makes the steps under that initiative, each
//                with the check list (tasks.po_checklist) for QA. A leg that is On hold (postponed) is refused.
//   PLA-I88-18, an order's plan may carry the shape the PO chose (its role prompt's «Choose the shape»): ticket (one
//                step, one standalone ticket), extend (parent: an open initiative; the steps go under it after its
//                last phase) or initiative (Plania makes the initiative from the plan's title and understood line,
//                then the steps under it in order). The owner may change it before accepting. When the order is an
//                idea record (an order of kind idea), what the plan made becomes its promoted_to.
// The message body is a prose copy (numbered options), so an older screen still reads it through parseProposal.
// Only the project's PO (or Asistente) may propose; the author is the agent behind the actor.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { ORDER_PLAN_SHAPES, type OrderPlanShape, type PlanQuestion, type PoCheck, type ProposalCost, type ProposalData, type ThreadLink } from "../db/schema.js";
import { agentOfCtx } from "../runner/events.js";
import { assertThreadAccess, checkLinks, messageView, postMessage, projectThread } from "../runner/threads.js";
import { readerOf, storeOf } from "../store/port.js";
import { ToolError } from "./errors.js";
import { recordEvent, webCtx, type Ctx } from "./tx.js";
import { createTask, setTask } from "./writes.js";
import { CLOSED, ST } from "../state/status.js";
import { defineWords, ownersEn, say } from "../words.js";

// PLA-I2-10: the plan's and the options' prose, the steps' scope and the order's note, in the install's language;
// the Spanish is unchanged.
export const PROPOSAL_WORDS = defineWords({
  es: {
    days: (n: number) => `${n} ${n === 1 ? "día" : "días"}`,
    delays: (what: string) => `retrasa ${what}`,
    planFor: (title: string) => `Plan para tu pedido: ${title}`,
    understood: (text: string) => `Entendí: ${text}`,
    step: (n: number, title: string, doneWhen: string) => `${n}. ${title} — hecho cuando: ${doneWhen}`,
    question: (text: string, options: string) => `¿${text}? ${options}`,
    cost: (text: string) => `Costo: ${text}`,
    waits: "Nada empieza hasta que digas «Sí, empiecen».",
    startsNow: "Empieza ya; el plan queda como información.",
    recommended: " (recomendado)",
    recommend: (n: number, why: string) => `Recomiendo la ${n}: ${why}`,
    together: (set: number[]) => `${set.join(" y ")} pueden ir juntas.`,
    scopeStep: (order: string | null, title: string) => `Paso del pedido ${order}: ${title}`,
    scopeUnderstood: (text: string) => `Lo que se entendió: ${text}`,
    scopeDoneWhen: (text: string) => `Hecho cuando: ${text}`,
    scopeAnswers: (lines: string) => `Respuestas del dueño:\n${lines}`,
    scopeChecklist: (lines: string) => `Check list del PO (QA la verifica):\n${lines}`,
    parked: "Plan propuesto: espera «Aprobar el plan» en el piso.",
    parkedOrder: "Plan propuesto: espera «Empezar» en Te toca.",
    shapeLine: (shape: string) => `Forma: ${shape}`,
    shapes: { ticket: "un solo ticket", extend: (parent: string) => `pasos nuevos en ${parent}`, initiative: "una iniciativa nueva" },
    initiativeScope: (order: string | null, understood: string) => `Iniciativa del pedido ${order}. Lo que se entendió: ${understood}`,
  },
  en: {
    days: (n: number) => `${n} ${n === 1 ? "day" : "days"}`,
    delays: (what: string) => `delays ${what}`,
    planFor: (title: string) => `Plan for your request: ${title}`,
    understood: (text: string) => `Understood: ${text}`,
    step: (n: number, title: string, doneWhen: string) => `${n}. ${title} — done when: ${doneWhen}`,
    question: (text: string, options: string) => `${text}? ${options}`,
    cost: (text: string) => `Cost: ${text}`,
    waits: "Nothing starts until you say «Yes, go ahead».",
    startsNow: "It starts now; the plan stays as information.",
    recommended: " (recommended)",
    recommend: (n: number, why: string) => `I recommend ${n}: ${why}`,
    together: (set: number[]) => `${set.join(" and ")} can go together.`,
    scopeStep: (order: string | null, title: string) => `Step of request ${order}: ${title}`,
    scopeUnderstood: (text: string) => `What was understood: ${text}`,
    scopeDoneWhen: (text: string) => `Done when: ${text}`,
    scopeAnswers: (lines: string) => `${ownersEn({ capital: true })} answers:\n${lines}`,
    scopeChecklist: (lines: string) => `The PO's check list (QA checks it):\n${lines}`,
    parked: "Plan proposed: it waits for «Approve the plan» on the floor.",
    parkedOrder: "Plan proposed: it waits for «Start» in Your turn.",
    shapeLine: (shape: string) => `Shape: ${shape}`,
    shapes: { ticket: "one ticket", extend: (parent: string) => `new steps in ${parent}`, initiative: "a new initiative" },
    initiativeScope: (order: string | null, understood: string) => `Initiative of request ${order}. What was understood: ${understood}`,
  },
});

type ActorIn = { agent?: string; session_id: string; machine?: string; model?: string };
export type ProposeInput = {
  project: string;
  kind: "choice" | "plan";
  title: string;
  options?: { label: string; effect?: string; cost?: ProposalCost; recommended?: boolean }[];
  recommended_reason?: string;
  combinable?: number[][];
  order?: string;
  understood?: string;
  steps?: { title: string; done_when: string; work_type?: string }[];
  cost?: ProposalCost;
  links?: unknown;
  leg?: string;
  questions?: { text: string; options: string[]; suggested?: number }[];
  checklist?: string[];
  shape?: string;
  parent?: string;
};

export const PLAN_MAX_STEPS = 4;
export const PLAN_MAX_QUESTIONS = 3;
export const CHECKLIST_SIZE = 3;
// «Planea «<title>»: …» is how the floor's Que PO lo planee words an order (company-move.ts PLAN_LEG).
// PLA-I2-10: «Plan «<title>»» in English. A marker word and the title in «», read in both languages whatever the
// install's (test/i2-10-server.test.ts lists it).
export const LEG_MARK = /(?:Planea|Plan) «([^»]+)»/;
export const legTitleOf = (text: string) => LEG_MARK.exec(text)?.[1]?.trim() ?? null;
// A leg plan carries the questions and the check list; an order's plan (PLA-I36-8) does not.
export const isLegPlan = (p: Pick<ProposalData, "kind" | "leg">) => p.kind === "plan" && !!p.leg;
// The owner's edited list, as stored on each step.
export const poChecks = (list: string[]): PoCheck[] => list.map((text, i) => ({ n: i + 1, text, done: false, done_at: null, done_by: null }));

const STEP_TYPES = ["code", "ops", "research", "bug", "debt"];

export function costText(c: ProposalCost | undefined): string {
  if (!c) return "";
  const w = say(PROPOSAL_WORDS);
  return [
    c.tickets != null ? `${c.tickets} ${c.tickets === 1 ? "ticket" : "tickets"}` : "",
    c.days != null ? w.days(c.days) : "",
    c.tokens != null ? `~${c.tokens >= 1_000_000 ? `${Math.round(c.tokens / 100_000) / 10}M` : `${Math.round(c.tokens / 1000)}k`} tokens` : "",
    c.delays ? w.delays(c.delays) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// PLA-I88-18: the shape in the owner's words.
export const shapeWords = (p: Pick<ProposalData, "shape" | "parent">): string => {
  const w = say(PROPOSAL_WORDS).shapes;
  return p.shape === "extend" ? w.extend(p.parent ?? "") : p.shape === "initiative" ? w.initiative : p.shape === "ticket" ? w.ticket : "";
};

/** PLA-I88-18: the shape and parent of an order's plan, checked; throws bad(field, hint). null when none was given. */
export function checkShape(raw: { shape?: string | null; parent?: string | null }, steps: number, bad: (field: string, hint: string) => ToolError): { shape: OrderPlanShape; parent: string | null } | null {
  const shape = raw.shape?.trim();
  if (!shape) return null;
  if (!(ORDER_PLAN_SHAPES as readonly string[]).includes(shape)) throw bad("shape", `one of ${ORDER_PLAN_SHAPES.join(", ")}`);
  const parent = raw.parent?.trim() || null;
  if (shape === "ticket" && steps !== 1) throw bad("shape", "shape ticket is one step");
  if (shape === "extend" && !parent) throw bad("parent", "shape extend names the open initiative the steps go under");
  return { shape: shape as OrderPlanShape, parent: shape === "extend" ? parent : null };
}

// The prose copy kept in the body.
export function proposalBody(p: ProposalData): string {
  const w = say(PROPOSAL_WORDS);
  if (p.kind === "plan") {
    const lines = [
      w.planFor(p.title),
      p.understood ? w.understood(p.understood) : "",
      p.shape ? w.shapeLine(shapeWords(p)) : "",
      ...p.steps.map((s, i) => w.step(i + 1, s.title, s.done_when)),
      ...(p.questions ?? []).map((q) => w.question(q.text.replace(/^¿|\?$/g, ""), q.options.map((o, i) => (i === q.suggested ? `[${o}]` : o)).join(" / "))),
      (p.checklist ?? []).length ? `Check list: ${p.checklist!.join(" · ")}` : "",
      costText(p.cost) ? w.cost(costText(p.cost)) : "",
      p.needs_approval ? w.waits : w.startsNow,
    ];
    return lines.filter(Boolean).join("\n");
  }
  const lines = [
    `${p.title}:`,
    ...p.options.map((o) => `${o.n}. ${o.label}${o.recommended ? w.recommended : ""}${o.effect ? ` — ${o.effect}` : ""}${costText(o.cost) ? ` · ${costText(o.cost)}` : ""}`),
    p.recommended_reason ? w.recommend(p.options.find((o) => o.recommended)?.n ?? 1, p.recommended_reason) : "",
    ...p.combinable.map((set) => w.together(set)),
  ];
  return lines.filter(Boolean).join("\n");
}

export function checkProposal(input: ProposeInput, approval: boolean, links: ThreadLink[]): ProposalData {
  const bad = (field: string, hint: string) => new ToolError("INVALID_FILTER", { field, hint });
  const title = input.title?.trim();
  if (!title) throw bad("title", "one line");
  if (input.kind === "choice") {
    const opts = input.options ?? [];
    if (opts.length < 2 || opts.length > 6) throw bad("options", "2 to 6 options");
    const recommended = opts.filter((o) => o.recommended).length;
    if (recommended > 1) throw bad("options", "one recommended option at most");
    const options = opts.map((o, i) => ({ n: i + 1, label: o.label.trim(), effect: (o.effect ?? "").trim(), cost: o.cost ?? {}, recommended: !!o.recommended }));
    if (options.some((o) => !o.label)) throw bad("options", "every option has a label");
    const combinable = (input.combinable ?? []).map((set) => [...new Set(set)].sort((a, b) => a - b));
    for (const set of combinable) if (set.length < 2 || set.some((n) => n < 1 || n > options.length)) throw bad("combinable", "sets of two or more option numbers");
    return { kind: "choice", title, options, recommended_reason: input.recommended_reason?.trim() || null, combinable, order: null, understood: null, steps: [], cost: input.cost ?? {}, links, needs_approval: false, created: [] };
  }
  if (input.kind !== "plan") throw bad("kind", "choice or plan");
  if (!input.order?.trim()) throw bad("order", "the key of the owner's order this plan answers");
  if (!input.understood?.trim()) throw bad("understood", "what you understood, one line");
  const steps = (input.steps ?? []).map((s) => ({ title: s.title.trim(), done_when: s.done_when.trim(), work_type: s.work_type ?? "code" }));
  const leg = input.leg?.trim() || null;
  const max = leg ? PLAN_MAX_STEPS : 10;
  if (steps.length < 1 || steps.length > max) throw bad("steps", `1 to ${max} steps`);
  if (steps.some((s) => !s.title || !s.done_when)) throw bad("steps", "each step has a title and done_when");
  if (steps.some((s) => !STEP_TYPES.includes(s.work_type))) throw bad("steps", `work_type one of ${STEP_TYPES.join(", ")}`);
  const base: ProposalData = { kind: "plan", title, options: [], recommended_reason: null, combinable: [], order: input.order.trim(), understood: input.understood.trim(), steps, cost: input.cost ?? {}, links, needs_approval: approval, created: [] };
  if (!leg) {
    if (input.questions?.length || input.checklist?.length) throw bad("leg", "questions and checklist go with a plan for a leg: pass leg (the initiative's key)");
    const shaped = checkShape(input, steps.length, bad);
    return shaped ? { ...base, shape: shaped.shape, parent: shaped.parent, initiative: null } : base;
  }
  if (input.shape) throw bad("shape", "a plan for a leg already has its initiative: no shape");
  return { ...base, needs_approval: true, leg, questions: checkQuestions(input.questions ?? [], bad), checklist: checkChecklist(input.checklist, bad), later_at: null, answers: null };
}

type Bad = (field: string, hint: string) => ToolError;
function checkQuestions(raw: NonNullable<ProposeInput["questions"]>, bad: Bad): PlanQuestion[] {
  if (raw.length > PLAN_MAX_QUESTIONS) throw bad("questions", `${PLAN_MAX_QUESTIONS} closed questions at most`);
  return raw.map((q) => {
    const text = q.text.trim();
    const options = q.options.map((o) => o.trim()).filter(Boolean);
    const suggested = q.suggested ?? 0;
    if (!text || options.length < 2 || options.length > 4) throw bad("questions", "each question has text and 2 to 4 answers");
    if (!Number.isInteger(suggested) || suggested < 0 || suggested >= options.length) throw bad("questions", "suggested is the index (0-based) of one of its answers");
    return { text, options, suggested };
  });
}
export function checkChecklist(raw: string[] | undefined, bad: Bad = (field, hint) => new ToolError("INVALID_FILTER", { field, hint })): string[] {
  const list = (raw ?? []).map((c) => c.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (list.length !== CHECKLIST_SIZE) throw bad("checklist", `${CHECKLIST_SIZE} things to verify, one line each`);
  if (list.some((c) => c.length > 200)) throw bad("checklist", "200 characters per line at most");
  return list;
}

// The plan's tickets: one Ready ticket per step, in the order's project. Returns their keys.
// PLA-I46-11: a leg plan's steps go under its initiative, in order (phase 1..n, each blocked by the one before), with the answers the owner kept
// and the check list in the scope, and the list itself on tasks.po_checklist for QA to tick.
export async function makeSteps(db: Db, slug: string, p: ProposalData, ctx: Ctx): Promise<string[]> {
  const keys: string[] = [];
  const legPlan = isLegPlan(p);
  // PLA-I88-18: the shape decides where the steps go. initiative: Plania makes it now; extend: under the parent, after
  // its last phase. Both chain their steps as a leg's are. ticket (or no shape): standalone, as before.
  const w0 = say(PROPOSAL_WORDS);
  let under: string | null = legPlan ? p.leg! : null;
  let firstPhase = 1;
  if (!legPlan && p.shape === "initiative") {
    const made = (await createTask(db, { project: slug, kind: "initiative", title: p.title.slice(0, 200), scope: w0.initiativeScope(p.order, p.understood ?? p.title) } as never, ctx)) as { key: string };
    under = made.key;
    p.initiative = made.key;
  } else if (!legPlan && p.shape === "extend" && p.parent) {
    const pid0 = await projectIdOf(db, slug);
    const parent = pid0 ? await readerOf(db).get("tasks", { projectId: pid0, key: p.parent, kind: "initiative" }) : undefined;
    if (!parent || CLOSED_INITIATIVE.includes(parent.status)) throw new ToolError("INITIATIVE_NOT_FOUND", { key: p.parent, hint: "parent is an open initiative of this project" });
    const siblings = await readerOf(db).find("tasks", { parentId: parent.id });
    under = parent.key;
    firstPhase = Math.max(0, ...siblings.map((t) => t.phase ?? 0)) + 1;
    p.initiative = parent.key;
  }
  const answers = legPlan ? (p.questions ?? []).map((q, i) => `- ${q.text}: ${q.options[p.answers?.[i] ?? q.suggested]}`) : [];
  const list = legPlan ? (p.checklist ?? []) : [];
  const pid = list.length ? await projectIdOf(db, slug) : null;
  for (const [i, s] of p.steps.entries()) {
    const w = say(PROPOSAL_WORDS);
    const scope = [
      w.scopeStep(p.order, p.title),
      w.scopeUnderstood(p.understood ?? ""),
      w.scopeDoneWhen(s.done_when),
      answers.length ? w.scopeAnswers(answers.join("\n")) : "",
      list.length ? w.scopeChecklist(list.map((c) => `- ${c}`).join("\n")) : "",
    ].filter(Boolean);
    const made = (await createTask(
      db,
      {
        project: slug,
        title: s.title.slice(0, 200),
        status: "Ready",
        work_type: s.work_type,
        priority: "P2",
        scope: scope.join("\n\n"),
        checks: [s.done_when],
        // A leg's steps run in order: each waits for the one before it (the runner wakes it when that one lands).
        ...(under ? { parent_key: under, phase: firstPhase + i, ...(i > 0 ? { blocked_by: [keys[i - 1]] } : {}) } : {}),
      } as never,
      ctx,
    )) as { key: string };
    // A write of its own after createTask's (no event, no version bump), as before.
    if (pid) await storeOf(db).write(pid, {}, (uow) => uow.update("tasks", { key: made.key, projectId: pid }, { poChecklist: poChecks(list) }));
    keys.push(made.key);
  }
  await linkIdeaOrder(db, slug, p.order ?? null, p.initiative ?? (p.shape === "ticket" || (!p.shape && keys.length === 1) ? (keys[0] ?? null) : null));
  return keys;
}

const CLOSED_INITIATIVE: readonly string[] = CLOSED;

// PLA-I88-18: an order that is an idea record (the owner asked for an idea) records what its plan became. The owner's
// «Empezar» (or the PO's plan where nobody approves plans) is the go the valve asks for, so this writes the link itself.
async function linkIdeaOrder(db: Db, slug: string, order: string | null, became: string | null): Promise<void> {
  if (!order || !became) return;
  const pid = await projectIdOf(db, slug);
  if (!pid) return;
  await storeOf(db).write(pid, {}, (uow) => uow.update("tasks", { projectId: pid, key: order, kind: "idea", promotedTo: null, status: ST.open }, { promotedTo: became, updatedAt: uow.now }));
}

const projectIdOf = async (db: Db, slug: string) => (await readerOf(db).get("projects", { slug }))?.id ?? null;

// The leg a plan fills: the key the PO passed, else the open initiative whose title the order names.
export async function legOf(db: Db, projectId: string, leg: string | null, orderText: string) {
  const all = await readerOf(db).find("tasks", { projectId, kind: "initiative" });
  if (leg) return all.find((t) => t.key === leg) ?? null;
  const title = legTitleOf(orderText);
  return title ? (all.find((t) => t.title === title && !["Done", "Won't do", "Released"].includes(t.status)) ?? null) : null;
}
export const POSTPONED = ["On hold"];

async function parkOrder(db: Db, slug: string, key: string, ctx: Ctx, note: string = say(PROPOSAL_WORDS).parked) {
  const pid = await projectIdOf(db, slug);
  const o = pid ? await readerOf(db).get("tasks", { projectId: pid, key }) : undefined;
  if (!o || !["Ready", "In progress"].includes(o.status)) return;
  await setTask(db, { project: slug, key, status: "Backlog", version: o.version, note } as never, ctx);
}

export async function propose(db: Db, input: ProposeInput, ctx: Ctx) {
  const p = await readerOf(db).get("projects", { slug: input.project });
  if (!p) throw new ToolError("PROJECT_NOT_FOUND", { project: input.project });
  const ref = { thread: await projectThread(db, p.id), project: p };
  const { agent, role } = await assertThreadAccess(db, await agentOfCtx(db, ctx), ref);
  if (role !== "product-owner" && role !== "asistente") throw new ToolError("THREAD_FORBIDDEN", { hint: "only the project's PO proposes" });
  let leg: string | null = input.kind === "plan" ? input.leg?.trim() || null : null;
  if (input.kind === "plan" && input.order) {
    const o = await readerOf(db).get("tasks", { projectId: p.id, key: input.order.trim() });
    const found = o ? await legOf(db, p.id, leg, `${o.title}\n${o.scope}`) : null;
    if (leg && !found) throw new ToolError("TASK_NOT_FOUND", { key: leg, hint: "leg is the key of the initiative this plan fills" });
    if (found && POSTPONED.includes(found.status)) throw new ToolError("LEG_POSTPONED", { key: found.key, status: found.status, hint: "that leg is postponed on purpose: planning it is not permission to start it" });
    leg = found?.key ?? null;
  }
  // PLA-I87-21: an order sent with «Hacerlo ya» never waits for plan approval (a leg plan always does, checkProposal).
  const sentNow = input.kind === "plan" && !!input.order && (await orderSentNow(db, p.id, input.order.trim()));
  const data = checkProposal({ ...input, leg: leg ?? undefined }, !!p.settings.plan_approval && !sentNow, checkLinks(input.links));
  if (data.kind === "plan") {
    const order = await readerOf(db).get("tasks", { projectId: p.id, key: data.order! });
    if (!order) throw new ToolError("TASK_NOT_FOUND", { key: data.order, hint: "order is the key of the owner's order in this project" });
    if (!data.needs_approval) data.created = await makeSteps(db, p.slug, data, ctx);
    if (!data.links.some((l) => l.kind === "ticket" && l.ref === data.order)) data.links.unshift({ kind: "ticket", ref: data.order!, title: data.title.slice(0, 200) });
  }
  const msg = await postMessage(db, ref, { author: { agent: agent.slug, role }, body: proposalBody(data), links: data.links.slice(0, 10), proposal: data }, ctx);
  // PLA-I46-11: a leg plan is the whole answer to its order. The order is parked in Backlog so it neither wakes the
  // PO again nor reads as a delivery; the plan waits on the floor, and Aprobar el plan closes the order.
  // PLA-260: an order's plan that waits for the owner parks the order the same way. Held In progress by the PO's run,
  // the run ended holding it and the loop (held-by-ended-run) woke the PO again and again until the owner answered.
  if (isLegPlan(data)) await parkOrder(db, p.slug, data.order!, ctx);
  else if (data.kind === "plan" && data.needs_approval) await parkOrder(db, p.slug, data.order!, ctx, say(PROPOSAL_WORDS).parkedOrder);
  return { thread: ref.thread.id, message: await messageView(db, msg, p.id), proposal: data };
}

// PLA-I87-21: the mark an order sent with «Hacerlo ya» carries, so a plan proposed for it later skips approval.
export const ORDER_NOW_EVENT = "order.now";

export async function markOrderNow(db: Db, slug: string, key: string): Promise<void> {
  const pid = await projectIdOf(db, slug);
  const t = pid ? await readerOf(db).get("tasks", { projectId: pid, key }) : undefined;
  // PLA-I98-6: through writeTx (recordEvent), so the bus and the loop hear the mark.
  if (t) await recordEvent(db, { id: t.projectId, slug }, { ...webCtx, tool: "order.now" }, ORDER_NOW_EVENT, { id: t.id, key }, { mode: "ya" });
}

export async function orderSentNow(db: Db, projectId: string, key: string): Promise<boolean> {
  return (await readerOf(db).count("events", { projectId, taskKey: key, type: ORDER_NOW_EVENT })) > 0;
}

type WriteCtx = (tool: string, input: { actor: ActorIn; request_id?: string; verbose?: boolean }, identity: Identity | undefined) => Ctx;

export const registerProposalTools = (
  server: McpServer,
  host: { db: Db; identity: Identity | undefined; writeCtx: WriteCtx; actor: z.ZodType; request_id: z.ZodType; run: (fn: () => Promise<unknown>) => Promise<CallToolResult>; write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false } },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, write } = host;
  const cost = z.object({ tickets: z.number().int().min(0).max(100).optional(), days: z.number().min(0).max(365).optional(), tokens: z.number().int().min(0).max(100_000_000).optional(), delays: z.string().max(200).optional() });
  server.registerTool(
    "propose",
    {
      description: [
        "Post a proposal as data in your project's thread; the owner decides it in Te toca. Only the project's PO.",
        "kind choice: title, 2 to 6 options {label, effect (what changes), cost {tickets, days, tokens, delays}, recommended}, recommended_reason, combinable (sets of option numbers that may go together, e.g. [[1, 2]]; omit when they exclude each other). It stays in Te toca until answered, even if you write again.",
        "kind plan: the answer to one of the owner's orders. order (the order ticket's key), understood (one line, plain words), steps [{title, done_when, work_type code|ops|research|bug|debt}], cost. When the project approves plans, do not create tickets: Plania makes one Ready ticket per step when someone presses \"Sí, empiecen\". Otherwise the tickets are made now.",
        "shape (your role prompt's «Choose the shape»): ticket (exactly one step, one standalone ticket), extend (parent: the open initiative the steps join, after its last phase) or initiative (Plania makes the initiative from title and understood, then the steps under it, in order). The owner may change it before accepting. An order that is an idea records what the plan became.",
        "Plan for a leg of the route (the order says «Planea «<title>»»): also pass leg (that initiative's key; found from the title when omitted), at most 4 steps, questions (up to 3 closed ones: {text, options 2 to 4 short answers, suggested: index of the one you recommend}) and checklist (exactly 3 short things QA verifies on every step). It always waits for the owner's «Aprobar el plan»; then the steps are made under that initiative. A postponed (On hold) leg is refused: never plan it to start it.",
        "No keys, branch names or the word sandbox in title, labels or understood: anyone at the machine reads them.",
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        project: z.string().min(1),
        kind: z.enum(["choice", "plan"]),
        title: z.string().min(1).max(200),
        options: z.array(z.object({ label: z.string().min(1).max(200), effect: z.string().max(300).optional(), cost: cost.optional(), recommended: z.boolean().optional() })).max(6).optional(),
        recommended_reason: z.string().max(300).optional(),
        combinable: z.array(z.array(z.number().int().min(1).max(6)).min(2).max(6)).max(6).optional(),
        order: z.string().max(40).optional(),
        understood: z.string().max(300).optional(),
        steps: z.array(z.object({ title: z.string().min(1).max(200), done_when: z.string().min(1).max(300), work_type: z.string().optional() })).max(10).optional(),
        cost: cost.optional(),
        leg: z.string().min(1).max(40).optional(),
        shape: z.enum(ORDER_PLAN_SHAPES).optional(),
        parent: z.string().min(1).max(40).optional(),
        questions: z.array(z.object({ text: z.string().min(1).max(200), options: z.array(z.string().min(1).max(80)).min(2).max(4), suggested: z.number().int().min(0).max(3).optional() })).max(3).optional(),
        checklist: z.array(z.string().min(1).max(200)).max(3).optional(),
        links: z.array(z.object({ kind: z.enum(["ticket", "doc", "pr", "idea", "question"]), ref: z.string().min(1).max(300), title: z.string().max(200) })).max(9).optional(),
      },
      annotations: write,
    },
    (raw) =>
      run(() => {
        const input = raw as ProposeInput & { actor: ActorIn; request_id?: string };
        return propose(db, input, writeCtx("propose", input, identity));
      }),
  );
};
