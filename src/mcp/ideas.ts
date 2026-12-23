import { readerOf } from "../store/port.js";
import { ToolError } from "./errors.js";
import type { Q } from "./tx.js";
import { defineWords, say } from "../words.js";

// An idea moves one stage at a time: idea → research → design → planning → ready.
// Leaving a stage (the forward move) needs that stage's doc, with the headings below as markdown
// headings. Nothing else holds it: that step was removed in 2.17 (PLA-I18), and the old
// questions stay on the ideas as read-only history. A step back is one stage and needs a note.
// Skipping a stage is INVALID_STAGE_MOVE.
// AUDIT-8: the doc is normally written by deliver_stage (src/mcp/stage-docs.ts), which takes the stage as data, checks
// what it says and renders these same headings; a doc attached by hand with the headings moves the idea as before.

export const STAGES = ["idea", "research", "design", "planning", "ready"] as const;
export type Stage = (typeof STAGES)[number];

type StageDoc = { doc: string; headings: readonly string[] };

export const STAGE_DOCS: Record<Exclude<Stage, "ready">, StageDoc> = {
  idea: { doc: "Idea", headings: ["Problem", "Who it is for", "Why now"] },
  research: { doc: "Research", headings: ["What we learned", "Options", "Recommendation"] },
  design: { doc: "Design", headings: ["Approach", "Scope", "Out of scope"] },
  planning: { doc: "Plan", headings: ["Steps", "Done when", "Risks"] },
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function hasHeading(markdown: string, heading: string): boolean {
  return new RegExp(`^#{1,6}[ \\t]+${esc(heading)}[ \\t]*$`, "im").test(markdown);
}

export function isStage(s: string): s is Stage {
  return (STAGES as readonly string[]).includes(s);
}

// PLA-I111-1 («La ruta a medida»): an idea's own route, tasks.route. It is an ordered subsequence of STAGES that always
// holds idea, planning and ready; only research and design can be left out. Null (or empty) is the full path: every
// idea made before routes existed keeps moving exactly as it did.
export const ROUTE_FIXED: readonly Stage[] = ["idea", "planning", "ready"];
export const ROUTE_OPTIONAL = ["research", "design"] as const;
export type OptionalStage = (typeof ROUTE_OPTIONAL)[number];

/** The stages the idea goes through, in order. Null or empty: the full path. */
export function routeOf(route: readonly string[] | null | undefined): Stage[] {
  if (!route?.length) return [...STAGES];
  return STAGES.filter((s) => ROUTE_FIXED.includes(s) || route.includes(s));
}

/** The stages its route leaves out (none on a null route). */
export function skippedOf(route: readonly string[] | null | undefined): OptionalStage[] {
  const r = routeOf(route);
  return ROUTE_OPTIONAL.filter((s) => !r.includes(s));
}

// PLA-I111-1: every stage the route leaves out is written as one event, so a skip is never silent: who left it out
// (product-owner, owner, server) and why, in the owner's words.
export const STAGE_SKIPPED = "stage.skipped";
// PLA-I111-2: a stage put back on the route (a step back to it, or the owner's «Pedir diseño»); and the route the idea
// stage decided, with the server's proposal beside it (route.decided {touches, proposed, route, by}).
export const ROUTE_ADDED = "route.added";
export const ROUTE_DECIDED = "route.decided";
// PLA-I111-6: on a step, at finish: its idea's route left Design out and the step changed a screen after all.
export const ROUTE_MISMATCH = "route.mismatch";
export type StageSkip = { stage: OptionalStage; why: string | null; by: string | null; at: Date | null };

/** The skipped stages of a route with the latest stage.skipped event's reason for each (why null when none was written). */
export function skipsOf(route: readonly string[] | null | undefined, evs: { type: string; payload: unknown; at?: Date }[]): StageSkip[] {
  return skippedOf(route).map((stage) => {
    const e = evs.findLast((x) => x.type === STAGE_SKIPPED && (x.payload as { stage?: string } | null)?.stage === stage);
    const p = (e?.payload ?? {}) as { why?: unknown; by?: unknown };
    return { stage, why: typeof p.why === "string" && p.why.trim() ? p.why.trim() : null, by: typeof p.by === "string" ? p.by : null, at: e?.at ?? null };
  });
}

/** The route to store for these optional stages: null when that is the full path (so the column stays null). */
export function routeWith(keep: readonly OptionalStage[]): Stage[] | null {
  if (ROUTE_OPTIONAL.every((s) => keep.includes(s))) return null;
  return STAGES.filter((s) => ROUTE_FIXED.includes(s) || (keep as readonly string[]).includes(s));
}

/** The optional stages a route keeps. */
export const keptOf = (route: readonly string[] | null | undefined): OptionalStage[] => ROUTE_OPTIONAL.filter((s) => routeOf(route).includes(s));

/** The stage after this one on the route (undefined at ready or off the route). */
export function nextOnRoute(route: readonly string[] | null | undefined, from: string | null): Stage | undefined {
  const r = routeOf(route);
  const i = r.indexOf(from as Stage);
  return i >= 0 ? r[i + 1] : undefined;
}

// "same" when the stage did not move. Throws INVALID_STAGE_MOVE otherwise, including a step back
// that came without a note.
// PLA-I111-2: the moves follow the idea's route. Forward goes to the next stage on it; a stage the route leaves out is
// STAGE_NOT_IN_ROUTE. Back goes to the stage before it on the route, or to a stage the route left out between the two
// («volver atrás puede añadir Diseño»): that answer is "add", and the caller puts the stage back on the route. A null
// route is the full path: exactly the moves of before (one stage at a time).
export function assertStageMove(from: string | null, to: string, note?: string, route?: readonly string[] | null): "same" | "forward" | "back" | "add" {
  if (from === to) return "same";
  const r = routeOf(route);
  const i = from ? r.indexOf(from as Stage) : -1;
  const j = r.indexOf(to as Stage);
  const allowed = i >= 0 ? [r[i - 1], r[i + 1]].filter((s): s is Stage => !!s) : [];
  // Back to a stage the route left out, between the stage before on the route and this one.
  const skippedBack = i > 0 && j < 0 && isStage(to) && STAGES.indexOf(to) > STAGES.indexOf(r[i - 1]!) && STAGES.indexOf(to) < STAGES.indexOf(r[i]!);
  if (skippedBack) {
    if (!note?.trim()) throw new ToolError("INVALID_STAGE_MOVE", { from, to, allowed, hint: "a step back needs a note" });
    return "add";
  }
  if (i >= 0 && j < 0 && isStage(to) && STAGES.indexOf(to) > STAGES.indexOf(r[i]!)) throw new ToolError("STAGE_NOT_IN_ROUTE", { from, to, route: r, next: r[i + 1] ?? null });
  if (i < 0 || j < 0 || Math.abs(j - i) !== 1) throw new ToolError("INVALID_STAGE_MOVE", { from, to, allowed });
  if (j < i && !note?.trim()) throw new ToolError("INVALID_STAGE_MOVE", { from, to, allowed, hint: "a step back needs a note" });
  return j > i ? "forward" : "back";
}

// PLA-112 (guided test PLA-86, F-9): Artist, finishing a run after the owner rewound the idea, moved it
// idea → research → design → planning in 3 s, through stages it does not own. Research and Artist move an idea only out
// of their own stage (forward or back); the PO, the Asistente, the owner and the server are not held here.
export const STAGE_OF_ROLE: Partial<Record<string, Stage>> = { research: "research", artist: "design" };
export function assertStageOwner(role: string | null, from: string | null): void {
  const owns = role ? STAGE_OF_ROLE[role] : undefined;
  if (owns && from !== owns) throw new ToolError("IDEA_STAGE_NOT_YOURS", { role, stage: from, owns });
}

export type StageDocRow = { title: string; markdown: string };
export type StageQuestion = { question: string; answered: boolean };

// What a forward move still lacks. Null when the doc and its headings are there.
export function forwardBlock(from: string, doc: StageDocRow | undefined): { code: "STAGE_REQUIREMENTS_MISSING"; doc: string; missing: string[] } | null {
  const req = STAGE_DOCS[from as Exclude<Stage, "ready">];
  if (!req) return null;
  if (!doc || doc.title !== req.doc) return { code: "STAGE_REQUIREMENTS_MISSING", doc: req.doc, missing: ["doc"] };
  const missing = req.headings.filter((h) => !hasHeading(doc.markdown, h));
  if (missing.length) return { code: "STAGE_REQUIREMENTS_MISSING", doc: req.doc, missing: [...missing] };
  return null;
}

// Shown on the project page. The stored headings and doc titles stay as written in the markdown.
// PLA-I2-10: in the install's language; the Spanish is unchanged. In English the stored names read as they are.
type IdeaWords = { ready: string; canMove: string; doc: (name: string) => string; heading: Record<string, string> };
export const IDEA_WORDS = defineWords<IdeaWords>({
  es: {
    ready: "Lista para promover",
    canMove: "Puede avanzar",
    doc: (name: string) => `Doc ${({ Idea: "Idea", Research: "Investigación", Design: "Diseño", Plan: "Plan" } as Record<string, string>)[name] ?? name}`,
    heading: {
      Problem: "Problema",
      "Who it is for": "Para quién es",
      "Why now": "Por qué ahora",
      "What we learned": "Qué aprendimos",
      Options: "Opciones",
      Recommendation: "Recomendación",
      Approach: "Enfoque",
      Scope: "Alcance",
      "Out of scope": "Fuera de alcance",
      Steps: "Pasos",
      "Done when": "Listo cuando",
      Risks: "Riesgos",
    },
  },
  en: {
    ready: "Ready to promote",
    canMove: "Can move on",
    doc: (name: string) => `${name} doc`,
    heading: {},
  },
});

// One line for the project page: the open question, else the doc or headings still missing,
// else that it can move. An old question still open (before migration 0030 closes it) reads
// as its question, like any other.
export function ideaWaitText(stage: string | null, docRows: StageDocRow[], qs: StageQuestion[]): string {
  const open = qs.find((q) => !q.answered);
  if (open) return open.question;
  const w = say(IDEA_WORDS);
  if (!stage || stage === "ready") return w.ready;
  const req = STAGE_DOCS[stage as Exclude<Stage, "ready">];
  if (!req) return w.canMove;
  const block = forwardBlock(stage, docRows.find((d) => d.title === req.doc));
  if (!block) return w.canMove;
  if (block.missing.includes("doc")) return w.doc(block.doc);
  return block.missing.map((h) => w.heading[h] ?? h).join(", ");
}

// What each idea on the project page is waiting on, keyed by task key.
export async function ideaWaits(db: Q, projectId: string): Promise<Map<string, string>> {
  const r = readerOf(db);
  const rows = await r.find("tasks", { projectId, kind: "idea" });
  const map = new Map<string, string>();
  if (!rows.length) return map;
  const ids = rows.map((t) => t.id);
  const docRows = await r.find("docs", { taskId: ids });
  const qRows = await r.find("questions", { taskId: ids }, { orderBy: [{ column: "askedAt" }] });
  for (const t of rows) {
    const mine = docRows.filter((d) => d.taskId === t.id);
    const qs = qRows.filter((q) => q.taskId === t.id).map((q) => ({ question: q.question, answered: !!q.answeredAt }));
    map.set(t.key, ideaWaitText(t.stage, mine, qs));
  }
  return map;
}

// The doc the forward move needs, if any. Used by set_task.
export async function assertForwardStage(db: Q, taskId: string, from: string, to: string): Promise<void> {
  const req = STAGE_DOCS[from as Exclude<Stage, "ready">];
  const docRows = req ? await readerOf(db).find("docs", { taskId }) : [];
  const block = forwardBlock(from, req ? docRows.find((d) => d.title === req.doc) : undefined);
  if (block) throw new ToolError("STAGE_REQUIREMENTS_MISSING", { from, to, doc: block.doc, missing: block.missing });
}
