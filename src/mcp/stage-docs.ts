// AUDIT-8: an idea stage delivers data, not headings. `deliver_stage` takes the stage's fields, checks what they
// say (not only their shape), renders the stage doc with the headings forwardBlock already reads, stores it with the
// usual doc write and keeps the data in a `stage.delivered` event {stage, data, doc_version}. No table, no column.
//   idea      problem, who, why_now, decisions (0 to 6 closed questions, each with the option the PO recommends),
//             title (PLA-I92-10: a short name in the owner's plain words; it renames the idea, his words stay in owner_words)
//   research  learned, options (2 to 4), recommendation {option, why}, unknowns
//   design    approach, scope, out_of_scope (at least one thing); PLA-I119-1: options [{group, name, line}] (every
//             option the frames show, by their group), recommended (a group), answers [{note, done, text}] (Artist's
//             answer to each of the owner's notes on the previous round)
//   planning  steps (1 to 6: title, done_when, try_it, work_type; PLA-I73: esqueleto, depends_on, files, effort, muestra), risks, size
// Every index in the data is 0-based (decisions[].recommended, recommendation.option), as propose's `suggested` is.
// A decision is an assumption until the owner picks on his screen (src/api/company-idea.ts, event `idea.decision`):
// the doc's Assumptions section carries one line per decision and that line is rewritten when he decides. His pick
// outlives a new delivery: it is matched by the question's words.
// attach_doc with the headings still works; a doc written that way after a delivery makes the stored data stale, and
// the reads fall back to parsing the Markdown (deliveredOf).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { parseMuestra, type Muestra } from "../captures/muestra.js";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import type { ProjectSettings } from "../db/schema.js";
import { readerOf, uowOf } from "../store/port.js";
import { gt, gte, type NewRow } from "../store/types.js";
import { docSummary, putDoc } from "./docs.js";
import { ToolError } from "./errors.js";
import { ROUTE_DECIDED, STAGE_DOCS, STAGE_SKIPPED, nextOnRoute, routeOf, skippedOf } from "./ideas.js";
import { TOUCHES, decideRoute, proposeRoute, type RouteDecision, type RouteInput, type Touches } from "./route.js";
import { findProject, requireTask } from "./queries.js";
import { writeTx, type Ctx, type Emit, type Q } from "./tx.js";
import { isOwnerAgent, ownerEs, ownerName } from "../owner.js";
import { runPrefixOf } from "../runner/run-session.js";
import { defineWords, say } from "../words.js";

export const DELIVERED = "stage.delivered";
export const DECISION = "idea.decision";
export const DELIVER_STAGES = ["idea", "research", "design", "planning"] as const;
export type DeliverStage = (typeof DELIVER_STAGES)[number];

// PLA-I102-2: importance and evidence, the PO's marks for the «Supuestos» map (each low or high; absent: unknown).
export type Mark = "low" | "high";
export type StageDecision = { question: string; options: string[]; recommended: number; why: string; importance?: Mark; evidence?: Mark };
// PLA-I102-2: an assumption a later stage relies on, in its words: the question, the answer it takes, and the 1-based
// number of the idea stage's decision it is (absent: an assumption of its own). «No cuadra» compares these.
export type StageAssumption = { question: string; answer: string; decision?: number };
export const MAX_ASSUMPTIONS = 8;
// PLA-I102-3: where a finding of research or design comes from. kind pedido: the owner's request; app: the product
// itself; web: outside; diseno: the design. parts: the parts of «La idea en una hoja» it supports.
export const SOURCE_KINDS = ["pedido", "app", "web", "diseno"] as const;
export const SOURCE_PARTS = ["problem", "who", "proposal", "inout", "look"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type SourcePart = (typeof SOURCE_PARTS)[number];
export type StageSource = { kind: SourceKind; line: string; url?: string; secondhand?: boolean; parts?: SourcePart[] };
export const MAX_SOURCES = 12;
/** PLA-I102-3: a link a source may carry: http or https only. */
export const isWebUrl = (s: string): boolean => {
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
  } catch {
    return false;
  }
};
// PLA-I92-10 (F-7): title is the idea's short name, in the owner's language; absent keeps the title it has.
// PLA-I111-2: touches and route: what the idea touches and the stops it needs (src/mcp/route.ts). Absent: the full path.
export type IdeaData = { problem: string; who: string; why_now: string; decisions: StageDecision[]; title?: string; touches?: Touches; route?: RouteInput };
/** PLA-I92-10: an idea's name: at most this many characters and words. */
export const IDEA_TITLE_MAX = 80;
export const IDEA_TITLE_WORDS = 8;
export type ResearchData = { learned: string[]; options: { title: string; text: string }[]; recommendation: { option: number; why: string }; unknowns: string[]; assumptions?: StageAssumption[]; sources?: StageSource[] };
// PLA-I119-1: the options Artist shows (round 1 shows every one), the one it recommends, and its answer to each of the
// owner's notes on the previous round (note: the note's 1-based number in his answer).
export type DesignOption = { group: string; name: string; line: string };
export type NoteAnswer = { note: number; done: boolean; text: string };
export const MAX_DESIGN_OPTIONS = 4;
export const MAX_NOTE_ANSWERS = 20;
export type DesignData = { approach: string; scope: string[]; out_of_scope: string[]; options?: DesignOption[]; recommended?: string; answers?: NoteAnswer[]; assumptions?: StageAssumption[]; sources?: StageSource[] };
export type PlanStep = {
  title: string;
  done_when: string;
  try_it: string;
  work_type: string;
  // PLA-I73-5: the skeleton step goes first (tables, names, sample data, empty screens); the others say which earlier
  // steps they need (0-based) and which files they touch, so steps with no shared files run at the same time.
  esqueleto?: boolean;
  depends_on?: number[];
  files?: string[];
  // PLA-I73-6: the effort of this step's Taller run (Motores), over the seat's.
  effort?: "low" | "medium" | "high";
  // PLA-I73-3: «Pruébalo» as the views El Probador will photograph, written with the plan; Taller delivers to it.
  muestra?: Muestra;
  // PLA-I109-2: does the owner see something change on a screen after this step. true: the step carries a muestra and
  // delivers the builder's photos of the part that changed; false: no muestra and no photos, even when it touches
  // screen files. Required on code, bug and debt steps; ops and research steps show nothing on a screen.
  se_ve?: boolean;
  // PLA-I111-3: what kind of change the step is, extending se_ve with a third kind. se_ve: the owner sees a screen
  // change (muestra required); se_comporta: the app does something new with no screen of its own, a mail, an export,
  // a nightly job (prueba, the plain-words way to check it, required; muestra optional); no_se_ve: logic, data, rules
  // (no muestra). Legacy plans send only se_ve: true reads as se_ve, false as no_se_ve. se_ve is still stored:
  // true for se_ve, false for no_se_ve, absent for se_comporta.
  cambio?: PlanCambio;
  prueba?: string;
};
export const PLAN_CAMBIOS = ["se_ve", "se_comporta", "no_se_ve"] as const;
export type PlanCambio = (typeof PLAN_CAMBIOS)[number];
/** PLA-I111-3: a plan step's kind of change, from cambio or the older se_ve mark (undefined when neither is set). */
export const cambioOfStep = (s: Pick<PlanStep, "cambio" | "se_ve"> | null | undefined): PlanCambio | undefined =>
  s?.cambio ?? (s?.se_ve === true ? "se_ve" : s?.se_ve === false ? "no_se_ve" : undefined);
export type PlanningData = { steps: PlanStep[]; risks: string[]; size: string | null; assumptions?: StageAssumption[] };
export type StageDataMap = { idea: IdeaData; research: ResearchData; design: DesignData; planning: PlanningData };
export type StageData = StageDataMap[DeliverStage];

export const MAX_DECISIONS = 6;
export const MAX_STEPS = 6;
const STEP_TYPES = ["code", "ops", "research", "bug", "debt"];
const CODE_STEPS = ["code", "bug", "debt"];

export const isDeliverStage = (s: string): s is DeliverStage => (DELIVER_STAGES as readonly string[]).includes(s);

// ---- Shape. Everything is optional here on purpose: a field that is absent is reported with the content checks
// below (STAGE_REQUIREMENTS_MISSING names every one at once); zod only refuses what is malformed (INVALID_FILTER).
const text = (max: number) => z.string().max(max);
// PLA-I97-2: the character limits the description states, so the text and the schema cannot drift apart.
export const LIM = { problem: 1500, who: 600, learned: 800, option: 800, approach: 2000, item: 400, done_when: 400 } as const;
const list = (max: number, item = 400) => z.array(text(item)).max(max);
// PLA-I102-2: the assumptions a later stage relies on.
const assumptionsShape = z.array(z.object({ question: text(300).optional(), answer: text(300).optional(), decision: z.number().int().min(1).max(MAX_DECISIONS).optional() }).strict()).max(MAX_ASSUMPTIONS).optional();
const markShape = z.enum(["low", "high"]).optional();
// PLA-I111-2: one optional stop of the route: needed, and why (required when it is skipped).
const routeChoiceShape = z.object({ needed: z.boolean(), why: text(400).optional() }).strict().optional();
// PLA-I102-3: research's and design's sources.
const sourcesShape = z
  .array(z.object({ kind: z.enum(SOURCE_KINDS), line: text(200).optional(), url: text(500).optional(), secondhand: z.boolean().optional(), parts: z.array(z.enum(SOURCE_PARTS)).max(SOURCE_PARTS.length).optional() }).strict())
  .max(MAX_SOURCES)
  .optional();
const SHAPES: Record<DeliverStage, z.ZodType> = {
  idea: z
    .object({
      title: text(200).optional(),
      problem: text(LIM.problem).optional(),
      who: text(LIM.who).optional(),
      why_now: text(LIM.who).optional(),
      decisions: z
        .array(z.object({ question: text(300).optional(), options: list(4, 120).optional(), recommended: z.number().int().min(0).max(3).optional(), why: text(400).optional(), importance: markShape, evidence: markShape }).strict())
        .max(MAX_DECISIONS)
        .optional(),
      // PLA-I111-2
      touches: z.enum(TOUCHES).optional(),
      route: z
        .object({ research: routeChoiceShape, design: routeChoiceShape })
        .strict()
        .optional(),
    })
    .strict(),
  research: z
    .object({
      // PLA-I97-2: 400 refused 13 of the 15 learned items runs sent over it (up to 1238); 800 holds a finding and its why.
      learned: list(12, LIM.learned).optional(),
      options: z.array(z.object({ title: text(140).optional(), text: text(LIM.option).optional() }).strict()).max(4).optional(),
      recommendation: z.object({ option: z.number().int().min(0).max(3).optional(), why: text(LIM.option).optional() }).strict().optional(),
      unknowns: list(12, LIM.learned).optional(),
      assumptions: assumptionsShape,
      sources: sourcesShape,
    })
    .strict(),
  design: z
    .object({
      approach: text(LIM.approach).optional(),
      scope: list(12, LIM.item).optional(),
      out_of_scope: list(12, LIM.item).optional(),
      options: z.array(z.object({ group: text(16).optional(), name: text(120).optional(), line: text(LIM.item).optional() }).strict()).max(MAX_DESIGN_OPTIONS).optional(),
      recommended: text(16).optional(),
      answers: z.array(z.object({ note: z.number().int().min(1).max(MAX_NOTE_ANSWERS).optional(), done: z.boolean().optional(), text: text(LIM.item).optional() }).strict()).max(MAX_NOTE_ANSWERS).optional(),
      assumptions: assumptionsShape,
      sources: sourcesShape,
    })
    .strict(),
  planning: z
    .object({
      steps: z
        .array(
          z
            .object({
              title: text(200).optional(),
              // PLA-I97-2: done_when at 300 was refused 17 times (longest 375).
              done_when: text(LIM.done_when).optional(),
              try_it: text(LIM.done_when).optional(),
              work_type: z.string().max(20).optional(),
              esqueleto: z.boolean().optional(),
              depends_on: z.array(z.number().int().min(0).max(MAX_STEPS - 1)).max(MAX_STEPS).optional(),
              files: z.array(text(200)).max(12).optional(),
              effort: z.enum(["low", "medium", "high"]).optional(),
              muestra: z.unknown().optional(),
              se_ve: z.boolean().optional(),
              cambio: z.enum(PLAN_CAMBIOS).optional(),
              prueba: text(300).optional(),
            })
            .strict(),
        )
        .max(MAX_STEPS)
        .optional(),
      risks: list(12, LIM.item).optional(),
      size: text(200).optional(),
      assumptions: assumptionsShape,
    })
    .strict(),
};

// PLA-I97-5: read by the test that holds the size walk to the schema's limits.
export const STAGE_SHAPES: Readonly<Record<DeliverStage, z.ZodType>> = SHAPES;

// PLA-I102-2: assumptions are optional on every stage after the idea.
const ASSUMPTIONS_HINT = `assumptions?: [{question, answer, decision?: 1-based number of the idea's decision it is}] (at most ${MAX_ASSUMPTIONS})`;
const SOURCES_HINT = `sources?: [{kind: pedido|app|web|diseno, line, url? (http or https), secondhand?: true when the page reports what someone else said, parts?: [problem|who|proposal|inout|look]}] (at most ${MAX_SOURCES})`;
const SHAPE_HINT: Record<DeliverStage, string> = {
  idea: "data is {title, problem, who, why_now, decisions: [{question, options: [2 to 4 short labels], recommended: 0-based index, why, importance?: low|high, evidence?: low|high}], touches?: screen|behaviour|internal, route?: {research?: {needed, why?}, design?: {needed, why?}}} with 0 to 6 decisions; title is a short name (8 words at most); a stop with needed false needs why",
  research: `data is {learned: [..], options: [{title, text}] (2 to 4), recommendation: {option: 0-based index, why}, unknowns: [..], ${ASSUMPTIONS_HINT}, ${SOURCES_HINT}}`,
  design: `data is {approach, scope: [..], out_of_scope: [at least one thing], options?: [{group (the frames' group: A, B, C), name, line}] (2 to ${MAX_DESIGN_OPTIONS}), recommended? (one of the options' groups), answers?: [{note (1-based number of the owner's note), done, text}], ${ASSUMPTIONS_HINT}, ${SOURCES_HINT}}`,
  planning: `data is {steps: [{title, done_when, try_it, work_type?, cambio (code, bug and debt steps: se_ve | se_comporta | no_se_ve; the older se_ve true/false is still read), prueba? (required when cambio is se_comporta), esqueleto?, depends_on?: [earlier 0-based indexes], files?: [globs], effort?: low|medium|high, muestra? (required when cambio is se_ve, absent when no_se_ve, optional when se_comporta)}] (1 to 6), risks: [..], size?, ${ASSUMPTIONS_HINT}}`,
};

// ---- Content.
const tidy = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
// Several lines of prose: kept as written, except a line that would read as a heading (the stage headings are how
// forwardBlock and the screen find each section).
const para = (s: string | undefined) =>
  (s ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^([ \t]*)(#{1,6})(?=[ \t])/gm, "$1\\$2")
    .trim();
const words = (s: string) => tidy(s).split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const PLACEHOLDER = /^(?:tbd|tba|todo|to do|to be (?:defined|decided|determined)|n\/?a|none|nothing|ninguno|ninguna|nada|pendiente|por definir|por hacer|por decidir|sin definir|placeholder|lorem ipsum.*|wip|same|idem|ídem|x+|\?+|\.+|…+|-+|_+)[.!]?$/i;
/** Nothing was said: empty, no letter in it, or a filler word. */
export const isPlaceholder = (s: string | undefined): boolean => {
  const t = tidy(s);
  return !t || !/\p{L}/u.test(t) || PLACEHOLDER.test(t);
};
const thin = (s: string | undefined, min: number) => isPlaceholder(s) || words(s ?? "") < min;

const VAGUE_DONE =
  /^(?:(?:it|this|that|everything|all|esto|eso|todo|ya|que|cuando|when)\s+)*(?:works?(?: well| fine| correctly| as expected)?|funciona(?: bien| correctamente)?|is (?:done|ready|finished|complete|completed|implemented|working)|done|ready|finished|completed?|implemented|est[aá] (?:listo|lista|hecho|hecha|terminado|terminada|completo|completa|implementado|implementada)|listo|hecho|terminado|implementado|se (?:termina|implementa|completa)|queda (?:listo|hecho))[.!]?$/i;
/** A `done_when` someone can check by looking: more than a filler, more than «it works», not the title again. */
export function isObservable(doneWhen: string | undefined, title = ""): boolean {
  const t = tidy(doneWhen);
  if (thin(t, 4) || VAGUE_DONE.test(t)) return false;
  const same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return same(t) !== same(title);
}

const HINTS = {
  prose: "say it in a sentence of your own (no TBD, n/a or a single word)",
  item: "one real line per item (no TBD, n/a, none)",
  done: "state what someone can see or check once it lands, e.g. «the list shows the three filters» or «POST /x returns 200 with the row»; not «it works» and not the title again",
  try: "say what someone can try once this step lands: where to go and what to do there, in a sentence",
  out: "name at least one thing this idea will not do; «nothing» is not an answer",
  cambio: "se_ve when the owner sees something change on a screen after this step; se_comporta when the app does something new with no screen of its own (a mail, an export, a nightly job); no_se_ve for logic, data, rules or parts that show nothing yet",
  prueba: "a se_comporta step says in plain words how to check it with no screen: what to do and what happens (e.g. «crea una cita para mañana: a las 18:00 llega el WhatsApp»)",
  seVe: "true when the owner sees something change on a screen after this step, false when it changes logic, data or rules, or adds parts that show nothing yet",
  seVeMuestra: "a step with se_ve true carries its muestra {frase, vistas, pasos}: every view names its part (scroll, the CSS selector of the section that changes)",
};

type Missing = { field: string; hint: string };
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

function malformed(stage: DeliverStage, field: string, hint: string): ToolError {
  return new ToolError("INVALID_FILTER", { field, hint, stage, shape: SHAPE_HINT[stage] });
}

function checkIdea(raw: Partial<IdeaData>, miss: (field: string, hint: string) => void): IdeaData {
  if (thin(raw.problem, 3)) miss("problem", HINTS.prose);
  if (isPlaceholder(raw.who)) miss("who", "name who has the problem");
  if (thin(raw.why_now, 3)) miss("why_now", HINTS.prose);
  const decisions = (raw.decisions ?? []).map((d, i) => {
    const at = `decisions[${i}]`;
    const options = (d.options ?? []).map(tidy);
    if (thin(d.question, 3)) miss(`${at}.question`, "a closed question the owner can answer by picking one option");
    if (options.length < 2 || options.some((o) => !o)) miss(`${at}.options`, "2 to 4 short labels, none empty");
    else if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw malformed("idea", `${at}.options`, "the options repeat: each label once");
    if (d.recommended === undefined) miss(`${at}.recommended`, "the 0-based index of the option you recommend: it applies unless the owner changes it");
    else if (options.length >= 2 && d.recommended >= options.length) throw malformed("idea", `${at}.recommended`, `0-based index of one of its ${options.length} options`);
    if (thin(d.why, 3)) miss(`${at}.why`, "why you recommend that option, in a sentence");
    return { question: tidy(d.question).replace(/\*/g, ""), options, recommended: d.recommended ?? 0, why: tidy(d.why), ...(d.importance ? { importance: d.importance } : {}), ...(d.evidence ? { evidence: d.evidence } : {}) };
  });
  const questions = decisions.map((d) => d.question.toLowerCase());
  const twice = questions.findIndex((q, i) => q && questions.indexOf(q) !== i);
  if (twice >= 0) throw malformed("idea", `decisions[${twice}].question`, "the same question twice: ask it once");
  const title = ideaTitle(raw.title);
  return { problem: para(raw.problem), who: para(raw.who), why_now: para(raw.why_now), decisions, ...(title ? { title } : {}), ...(raw.touches ? { touches: raw.touches } : {}), ...(raw.route ? { route: raw.route } : {}) };
}

/** PLA-I92-10 (F-7): the idea's short name, tidied; null when none was sent. Too long, too many words or a ticket key
 * is malformed: the owner reads it as the idea's name everywhere. */
export function ideaTitle(raw: string | undefined): string | null {
  const t = tidy(raw).replace(/\*/g, "").replace(/[.\s]+$/, "");
  if (!t) return null;
  if (t.length > IDEA_TITLE_MAX || t.split(" ").length > IDEA_TITLE_WORDS) throw malformed("idea", "title", `a short name for the idea, in the owner's plain words: ${IDEA_TITLE_WORDS} words and ${IDEA_TITLE_MAX} characters at most`);
  if (/\b[A-Z][A-Z0-9]*-(IDEA|I)?\d+\b/.test(t)) throw malformed("idea", "title", "plain words: no ticket keys");
  return t;
}

/** PLA-I102-2: the assumptions a stage relies on, tidied; absent stays absent. Each question once, each decision once. */
function checkAssumptions(stage: DeliverStage, raw: Partial<StageAssumption>[] | undefined, miss: (field: string, hint: string) => void): { assumptions?: StageAssumption[] } {
  if (!raw?.length) return {};
  const out = raw.map((a, i) => {
    const at = `assumptions[${i}]`;
    if (thin(a.question, 2)) miss(`${at}.question`, "the assumption as a question, in the idea's words, e.g. «Is the timer on by default?»");
    if (isPlaceholder(a.answer)) miss(`${at}.answer`, "the answer this stage relies on, in a few words (no TBD, n/a)");
    return { question: tidy(a.question).replace(/\*/g, ""), answer: tidy(a.answer).replace(/\*/g, ""), ...(a.decision ? { decision: a.decision } : {}) };
  });
  const qs = out.map((a) => normQuestion(a.question));
  const twice = qs.findIndex((q, i) => q && qs.indexOf(q) !== i);
  if (twice >= 0) throw malformed(stage, `assumptions[${twice}].question`, "the same assumption twice: state it once");
  const ns = out.map((a) => a.decision ?? 0);
  const again = ns.findIndex((n, i) => n && ns.indexOf(n) !== i);
  if (again >= 0) throw malformed(stage, `assumptions[${again}].decision`, "two assumptions point at the same decision: state it once");
  return { assumptions: out };
}

/** PLA-I102-3: the sources research or design list, tidied; absent stays absent. */
function checkSources(stage: DeliverStage, raw: Partial<StageSource>[] | undefined, miss: (field: string, hint: string) => void): { sources?: StageSource[] } {
  if (!raw?.length) return {};
  const out = raw.map((x, i) => {
    const at = `sources[${i}]`;
    const line = tidy(x.line).replace(/\*/g, "");
    if (thin(line, 2)) miss(`${at}.line`, "what the source is and what it says, in one short line");
    const url = tidy(x.url);
    if (url && !isWebUrl(url)) throw malformed(stage, `${at}.url`, "an http or https link, or leave url out");
    const parts = [...new Set(x.parts ?? [])];
    return { kind: x.kind!, line, ...(url ? { url } : {}), ...(x.secondhand ? { secondhand: true } : {}), ...(parts.length ? { parts } : {}) };
  });
  return { sources: out };
}

/** PLA-I102-2: a question or an answer as compared: case, accents, spaces and punctuation do not count. */
export const normQuestion = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function checkResearch(raw: Partial<ResearchData>, miss: (field: string, hint: string) => void): ResearchData {
  const items = (field: "learned" | "unknowns", need: boolean) => {
    const out = (raw[field] ?? []).map(tidy);
    if (need && !out.length) miss(field, "at least one thing you found out");
    out.forEach((x, i) => isPlaceholder(x) && miss(`${field}[${i}]`, HINTS.item));
    return out;
  };
  const learned = items("learned", true);
  const options = (raw.options ?? []).map((o, i) => {
    if (isPlaceholder(o.title)) miss(`options[${i}].title`, "a short name for the option");
    if (thin(o.text, 3)) miss(`options[${i}].text`, "what the option is and what it costs, in a sentence or two");
    return { title: tidy(o.title).replace(/\*/g, "").replace(/[.:]+$/, ""), text: tidy(o.text) };
  });
  if (options.length < 2) miss("options", "2 to 4 options, each {title, text}");
  const rec = raw.recommendation ?? ({} as Partial<ResearchData["recommendation"]>);
  if (rec.option === undefined) miss("recommendation.option", "the 0-based index of the option you recommend");
  else if (options.length >= 2 && rec.option >= options.length) throw malformed("research", "recommendation.option", `0-based index of one of the ${options.length} options`);
  if (thin(rec.why, 3)) miss("recommendation.why", "why that option, in a sentence");
  return { learned, options, recommendation: { option: rec.option ?? 0, why: para(rec.why) }, unknowns: items("unknowns", false), ...checkAssumptions("research", raw.assumptions, miss), ...checkSources("research", raw.sources, miss) };
}

function checkDesign(raw: Partial<DesignData>, miss: (field: string, hint: string) => void): DesignData {
  if (thin(raw.approach, 3)) miss("approach", HINTS.prose);
  const scope = (raw.scope ?? []).map(tidy);
  if (!scope.length) miss("scope", "at least one thing this idea does");
  scope.forEach((x, i) => isPlaceholder(x) && miss(`scope[${i}]`, HINTS.item));
  const out = (raw.out_of_scope ?? []).map(tidy);
  if (!out.length) miss("out_of_scope", HINTS.out);
  out.forEach((x, i) => isPlaceholder(x) && miss(`out_of_scope[${i}]`, HINTS.out));
  return { approach: para(raw.approach), scope, out_of_scope: out, ...checkDesignOptions(raw, miss), ...checkAssumptions("design", raw.assumptions, miss), ...checkSources("design", raw.sources, miss) };
}

/** PLA-I119-1: the design's options, its recommendation and its answers to the owner's notes; absent stays absent. */
function checkDesignOptions(raw: Partial<DesignData>, miss: (field: string, hint: string) => void): Pick<DesignData, "options" | "recommended" | "answers"> {
  const out: Pick<DesignData, "options" | "recommended" | "answers"> = {};
  if (raw.options !== undefined) {
    const options = raw.options.map((o, i) => {
      const group = tidy(o.group).toUpperCase();
      if (!group) miss(`options[${i}].group`, "the group its frames carry (A, B, C)");
      if (isPlaceholder(o.name)) miss(`options[${i}].name`, "a short name for the option");
      if (thin(o.line, 3)) miss(`options[${i}].line`, "what the option is and what it gives up, in a sentence");
      return { group, name: tidy(o.name).replace(/[.:]+$/, ""), line: tidy(o.line) };
    });
    if (options.length === 1) miss("options", "2 or more options, or none");
    if (new Set(options.map((o) => o.group)).size !== options.length) throw malformed("design", "options", "each option has its own group");
    if (options.length) out.options = options;
  }
  if (raw.recommended !== undefined) {
    const rec = tidy(raw.recommended).toUpperCase();
    if (!out.options?.some((o) => o.group === rec)) throw malformed("design", "recommended", "the group of one of the options you send");
    out.recommended = rec;
  } else if (out.options) miss("recommended", "the group of the option you recommend");
  if (raw.answers !== undefined) {
    const answers = raw.answers.map((a, i) => {
      if (a.note === undefined) miss(`answers[${i}].note`, "the 1-based number of the owner's note");
      if (a.done === undefined) miss(`answers[${i}].done`, "true when you did what the note asks");
      if (thin(a.text, 2)) miss(`answers[${i}].text`, "what you changed, or why not, in a sentence");
      return { note: a.note ?? 0, done: a.done ?? false, text: tidy(a.text) };
    });
    if (new Set(answers.map((a) => a.note)).size !== answers.length) throw malformed("design", "answers", "one answer per note");
    if (answers.length) out.answers = answers;
  }
  return out;
}

// PLA-I119-1: the options and the answers to the owner's notes, in the Design doc after its three sections.
function designExtras(d: DesignData): [string, string][] {
  const out: [string, string][] = [];
  if (d.options?.length) out.push(["Options", d.options.map((o) => `- **${o.group} · ${o.name}${o.group === d.recommended ? " (recommended)" : ""}.** ${o.line}`).join("\n")]);
  if (d.answers?.length) out.push(["Notes answered", d.answers.map((a) => `${a.note}. ${a.done ? "Changed" : "Not changed"}: ${a.text}`).join("\n")]);
  return out;
}

function checkPlanning(raw: Partial<PlanningData>, miss: (field: string, hint: string) => void): PlanningData {
  const steps = (raw.steps ?? []).map((s, i) => {
    const at = `steps[${i}]`;
    const title = tidy(s.title).replace(/\*/g, "").replace(/[.:]+$/, "");
    if (isPlaceholder(title)) miss(`${at}.title`, "a short name for the step");
    if (!isObservable(s.done_when, title)) miss(`${at}.done_when`, HINTS.done);
    if (thin(s.try_it, 3) || same(s.try_it ?? "", title)) miss(`${at}.try_it`, HINTS.try);
    const work_type = s.work_type ?? "code";
    if (!STEP_TYPES.includes(work_type)) throw malformed("planning", `${at}.work_type`, `one of ${STEP_TYPES.join(", ")}`);
    const step: PlanStep = { title, done_when: tidy(s.done_when), try_it: tidy(s.try_it), work_type };
    if (s.esqueleto) {
      if (i !== 0) throw malformed("planning", `${at}.esqueleto`, "only the first step can be the skeleton");
      step.esqueleto = true;
    }
    if (s.depends_on?.length) {
      const deps = [...new Set(s.depends_on)].sort((a, b) => a - b);
      if (deps.some((d) => d >= i)) throw malformed("planning", `${at}.depends_on`, "indexes of earlier steps only (0-based)");
      step.depends_on = deps;
    }
    const files = (s.files ?? []).map(tidy).filter(Boolean);
    if (files.length) step.files = files;
    if (s.effort) step.effort = s.effort;
    if (s.muestra !== undefined) {
      const m = parseMuestra(s.muestra);
      if (!m.ok) throw malformed("planning", `${at}.${m.field}`, m.hint);
      step.muestra = m.muestra;
    }
    // PLA-I109-2: the plan says, step by step, whether the owner sees a change on a screen; that mark (not the files a
    // step touches) decides whether it delivers photos.
    // PLA-I111-3: cambio says it in three kinds (se_ve, se_comporta, no_se_ve); se_ve alone is still read.
    if (CODE_STEPS.includes(work_type)) {
      if (s.cambio && s.se_ve !== undefined && cambioOfStep({ se_ve: s.se_ve }) !== s.cambio && !(s.cambio === "se_comporta" && s.se_ve === false))
        throw malformed("planning", `${at}.se_ve`, `se_ve ${s.se_ve} says the opposite of cambio ${s.cambio}: send cambio alone`);
      const cambio = cambioOfStep({ cambio: s.cambio, se_ve: s.se_ve });
      if (!cambio) miss(`${at}.cambio`, HINTS.cambio);
      else {
        step.cambio = cambio;
        if (cambio !== "se_comporta") step.se_ve = cambio === "se_ve";
        if (cambio === "se_ve" && !step.muestra) miss(`${at}.muestra`, HINTS.seVeMuestra);
        if (cambio === "no_se_ve" && step.muestra) throw malformed("planning", `${at}.muestra`, "a no_se_ve step (se_ve false) shows nothing on a screen: leave muestra out");
        const prueba = tidy(s.prueba);
        if (cambio === "se_comporta") {
          if (!prueba || isPlaceholder(prueba)) miss(`${at}.prueba`, HINTS.prueba);
          else step.prueba = prueba;
        } else if (prueba) step.prueba = prueba;
      }
    }
    return step;
  });
  if (!steps.length) miss("steps", `1 to ${MAX_STEPS} steps, each {title, done_when, try_it}`);
  const risks = (raw.risks ?? []).map(tidy);
  if (!risks.length) miss("risks", "at least one thing that could go wrong");
  risks.forEach((x, i) => isPlaceholder(x) && miss(`risks[${i}]`, HINTS.item));
  return { steps, risks, size: tidy(raw.size ?? undefined) || null, ...checkAssumptions("planning", raw.assumptions, miss) };
}

/** The stage's data, trimmed, or a refusal that names every field to fix. */
export function checkStageData<S extends DeliverStage>(stage: S, raw: unknown): StageDataMap[S] {
  const parsed = SHAPES[stage].safeParse(raw ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const unknown = issue.code === "unrecognized_keys" ? (issue as { keys?: string[] }).keys?.[0] : undefined;
    const path = [...issue.path.map(String), ...(unknown ? [unknown] : [])];
    const field = path.reduce((acc, part) => (/^\d+$/.test(part) ? `${acc}[${part}]` : acc ? `${acc}.${part}` : part), "") || "data";
    // PLA-I97-2: a size refusal names the limit, what was sent and the fix, not only zod's message.
    if (issue.code === "too_big") {
      const max = Number((issue as { maximum?: number | bigint }).maximum);
      const sent = issue.path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k as string] : undefined), raw);
      const n = typeof sent === "string" || Array.isArray(sent) ? sent.length : undefined;
      const unit = (issue as { origin?: string }).origin === "array" || Array.isArray(sent) ? "items" : "characters";
      const fix = unit === "items" ? `keep the ${max} that matter most` : `shorten it to ${max} characters or fewer: one or two plain sentences; the detail goes in the scope or a doc`;
      throw new ToolError("INVALID_FILTER", { field, hint: `at most ${max} ${unit}${n !== undefined ? `, you sent ${n}` : ""}`, max, ...(n !== undefined ? { sent: n } : {}), fix, stage, shape: SHAPE_HINT[stage] });
    }
    throw malformed(stage, field, unknown ? "not a field of this stage" : issue.message);
  }
  const missing: Missing[] = [];
  const miss = (field: string, hint: string) => void missing.push({ field, hint });
  const value = parsed.data as never;
  const data = stage === "idea" ? checkIdea(value, miss) : stage === "research" ? checkResearch(value, miss) : stage === "design" ? checkDesign(value, miss) : checkPlanning(value, miss);
  if (missing.length) {
    throw new ToolError("STAGE_REQUIREMENTS_MISSING", {
      stage,
      doc: STAGE_DOCS[stage].doc,
      missing: missing.map((m) => m.field),
      fix: Object.fromEntries(missing.map((m) => [m.field, m.hint])),
      hint: `fill ${missing.map((m) => m.field).join(", ")} and call deliver_stage again with the whole data; nothing was stored`,
    });
  }
  return data as StageDataMap[S];
}

// ---- The owner's picks.
export type DecisionPick = { question: string; label: string; at: Date | null };
export type DecisionState = StageDecision & { state: "assumed" | "decided"; chosen: number; at: Date | null };

/** Each decision with the option in force: his latest pick when the question and that label are still there, else the recommended one. */
export function decisionStates(decisions: StageDecision[], picks: DecisionPick[]): DecisionState[] {
  return decisions.map((d) => {
    const mine = picks.findLast((p) => same(p.question, d.question) && d.options.some((o) => same(o, p.label)));
    if (!mine) return { ...d, state: "assumed" as const, chosen: d.recommended, at: null };
    return { ...d, state: "decided" as const, chosen: d.options.findIndex((o) => same(o, mine.label)), at: mine.at };
  });
}

// ---- The doc. Headings as STAGE_DOCS names them; fixed words in the install's language, which is what the owner reads.
// PLA-I2-10: the doc's fixed words in the install's language; the Spanish is unchanged. Readers accept both
// («Tamaño» or "Size", src/api/company-idea.ts and company-pedido.ts).
export const STAGE_DOC_WORDS = defineWords({
  es: {
    q: (s: string) => `«${s}»`,
    assumed: (rec: string, why: string, others: string) => `Se asume ${rec} hasta que ${ownerEs()} decida: ${why} Otras opciones: ${others}.`,
    decided: (chosen: string) => `Decidido ${ownerEs("por")}: ${chosen}.`,
    poRecommended: (rec: string) => ` El PO recomendaba ${rec}.`,
    option: (n: number, title: string) => `**Opción ${n}: ${title}.**`,
    size: "Tamaño",
    // PLA-149: the wake reason for a stage delivered by a run older than the owner's words.
    late: (words: string) => `${ownerEs(undefined, { capital: true })} escribió esto y llegó después de que empezaste: revisa y vuelve a entregar. ${words}`,
    // PLA-I102-2: the PO's marks on a decision, and a later stage's «Relies on» line.
    importance: { high: "importa mucho", low: "importa poco" } as Record<Mark, string>,
    evidence: { high: "hay pruebas", low: "sin pruebas" } as Record<Mark, string>,
    marks: (parts: string[]) => ` (${parts.join(", ")})`,
    decisionN: (n: number) => ` (decisión ${n})`,
    // PLA-I102-3
    secondhand: " (de segunda mano)",
  },
  en: {
    q: (s: string) => `"${s}"`,
    assumed: (rec: string, why: string, others: string) => `Assumed ${rec} until ${ownerName("en")} decides: ${why} Other options: ${others}.`,
    decided: (chosen: string) => `Decided by ${ownerName("en")}: ${chosen}.`,
    poRecommended: (rec: string) => ` The PO recommended ${rec}.`,
    option: (n: number, title: string) => `**Option ${n}: ${title}.**`,
    size: "Size",
    late: (words: string) => `${ownerName("en", { capital: true })} wrote this and it arrived after you started: review it and deliver again. ${words}`,
    importance: { high: "matters a lot", low: "matters little" } as Record<Mark, string>,
    evidence: { high: "evidence found", low: "no evidence" } as Record<Mark, string>,
    marks: (parts: string[]) => ` (${parts.join(", ")})`,
    decisionN: (n: number) => ` (decision ${n})`,
    secondhand: " (secondhand)",
  },
});
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const ASSUMPTIONS = "Assumptions";
// PLA-I102-2: the section of a later stage's doc that restates the assumptions it relies on.
export const RELIES_ON = "Relies on";
// PLA-I102-3: the section of research's and design's docs that lists their sources.
export const SOURCES = "Sources";

/** One line of the Assumptions section. It starts with the number and the question in bold, which is how it is found again. */
export function decisionLine(n: number, d: StageDecision, chosen: number | null = null): string {
  const head = `${n}. **${d.question}**`;
  const rec = d.options[d.recommended]!;
  const w = say(STAGE_DOC_WORDS);
  // PLA-I102-2: the PO's marks, when it gave them.
  const marked = [d.importance ? w.importance[d.importance] : null, d.evidence ? w.evidence[d.evidence] : null].filter((x): x is string => !!x);
  const marks = marked.length ? w.marks(marked) : "";
  if (chosen === null) {
    const others = d.options.filter((_, i) => i !== d.recommended).map(w.q);
    return `${head} ${w.assumed(w.q(rec), d.why, others.join(", "))}${marks}`;
  }
  return `${head} ${w.decided(w.q(d.options[chosen]!))}${chosen === d.recommended ? "" : w.poRecommended(w.q(rec))}${marks}`;
}

/** The doc with that decision's line as decided. A doc someone rewrote by hand gets the line added under Assumptions. */
export function rewriteDecisionLine(markdown: string, n: number, d: StageDecision, chosen: number): string {
  const line = decisionLine(n, d, chosen);
  const at = new RegExp(`^[ \\t]*\\d+[.)][ \\t]+\\*\\*${esc(d.question)}\\*\\*.*$`, "m");
  if (at.test(markdown)) return markdown.replace(at, () => line);
  const heading = new RegExp(`^#{1,6}[ \\t]+${ASSUMPTIONS}[ \\t]*$`, "im").exec(markdown);
  if (!heading) return `${markdown.trimEnd()}\n\n## ${ASSUMPTIONS}\n\n${line}\n`;
  const start = heading.index + heading[0].length;
  const next = /^#{1,6}[ \t]+\S/m.exec(markdown.slice(start));
  const end = next ? start + next.index : markdown.length;
  return `${markdown.slice(0, end).trimEnd()}\n${line}\n${next ? `\n${markdown.slice(end)}` : ""}`;
}

/** Research's recommendation as one Markdown line: the option's number (as the screen counts them) and why. */
export const recommendationText = (d: ResearchData) => `${say(STAGE_DOC_WORDS).option(d.recommendation.option + 1, d.options[d.recommendation.option]!.title)} ${d.recommendation.why}`;

const bullets = (items: string[]) => items.map((x) => `- ${x}`).join("\n");
const numbered = (items: string[]) => items.map((x, i) => `${i + 1}. ${x}`).join("\n");
const sections = (parts: [string, string][]) => `${parts.map(([h, body]) => `## ${h}\n\n${body}`).join("\n\n")}\n`;
/** PLA-I102-3: «Sources»: one line per source, its link after it. */
function sourcesPart(parts: [string, string][], list: StageSource[] | undefined): [string, string][] {
  if (!list?.length) return parts;
  const w = say(STAGE_DOC_WORDS);
  return [...parts, [SOURCES, bullets(list.map((x) => `${x.line}${x.secondhand ? w.secondhand : ""}${x.url ? ` <${x.url}>` : ""}`))]];
}
/** PLA-I102-2: «Relies on»: one line per assumption the stage relies on. */
function reliesOn(parts: [string, string][], list: StageAssumption[] | undefined): [string, string][] {
  if (!list?.length) return parts;
  const w = say(STAGE_DOC_WORDS);
  return [...parts, [RELIES_ON, bullets(list.map((a) => `${w.q(a.question)} → ${a.answer}${a.decision ? w.decisionN(a.decision) : ""}`))]];
}

/** The stage doc. It passes forwardBlock, and the readers that parse Markdown find what they found before. */
export function renderStageDoc<S extends DeliverStage>(stage: S, data: StageDataMap[S], picks: DecisionPick[] = []): string {
  if (stage === "idea") {
    const d = data as IdeaData;
    const states = decisionStates(d.decisions, picks);
    const parts: [string, string][] = [
      ["Problem", d.problem],
      ["Who it is for", d.who],
      ["Why now", d.why_now],
    ];
    if (states.length) parts.push([ASSUMPTIONS, states.map((s, i) => decisionLine(i + 1, s, s.state === "decided" ? s.chosen : null)).join("\n")]);
    return sections(parts);
  }
  if (stage === "research") {
    const d = data as ResearchData;
    const parts: [string, string][] = [
      ["What we learned", bullets(d.learned)],
      ["Options", numbered(d.options.map((o) => `**${o.title}.** ${o.text}`))],
      ["Recommendation", recommendationText(d)],
    ];
    if (d.unknowns.length) parts.push(["Unknown", bullets(d.unknowns)]);
    return sections(sourcesPart(reliesOn(parts, d.assumptions), d.sources));
  }
  if (stage === "design") {
    const d = data as DesignData;
    return sections(
      sourcesPart(
        reliesOn(
          [
            ["Approach", d.approach],
            ["Scope", bullets(d.scope)],
            ["Out of scope", bullets(d.out_of_scope)],
            ...designExtras(d),
          ],
          d.assumptions,
        ),
        d.sources,
      ),
    );
  }
  const d = data as PlanningData;
  const parts: [string, string][] = [
    ["Steps", numbered(d.steps.map((s) => s.title))],
    ["Done when", numbered(d.steps.map((s) => s.done_when))],
    ["Try it", numbered(d.steps.map((s) => s.try_it))],
    ["Risks", bullets(d.risks)],
  ];
  if (d.size) parts.push([say(STAGE_DOC_WORDS).size, d.size]);
  return sections(reliesOn(parts, d.assumptions));
}

// ---- Reads.
const DOC_STAGE = Object.fromEntries(DELIVER_STAGES.map((s) => [STAGE_DOCS[s].doc, s])) as Record<string, DeliverStage>;
export const DELIVERY_EVENTS = [DELIVERED, DECISION, "doc.put"];

/** What an idea's events say was delivered as data, oldest first. A doc written by hand after a delivery drops that stage's data. */
export function deliveredOf(evs: { type: string; payload: unknown; at?: Date }[]): { stages: Partial<StageDataMap>; picks: DecisionPick[] } {
  const stages: Partial<Record<DeliverStage, StageData>> = {};
  const picks: DecisionPick[] = [];
  for (const e of evs) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    // deliver_stage writes the doc first and the data after it, so its own doc.put is always the older of the two.
    if (e.type === "doc.put" && DOC_STAGE[String(p.title)]) delete stages[DOC_STAGE[String(p.title)]!];
    else if (e.type === DELIVERED && isDeliverStage(String(p.stage)) && p.data && typeof p.data === "object") stages[p.stage as DeliverStage] = p.data as StageData;
    else if (e.type === DECISION && typeof p.question === "string" && typeof p.label === "string") picks.push({ question: p.question, label: p.label, at: e.at ?? null });
  }
  return { stages: stages as Partial<StageDataMap>, picks };
}

export async function deliveredFor(db: Q, taskId: string) {
  const evs = await readerOf(db).find("events", { taskId, type: DELIVERY_EVENTS }, { orderBy: [{ column: "id" }] });
  return deliveredOf(evs.map((e) => ({ type: e.type, payload: e.payload, at: e.createdAt })));
}

// ---- PLA-149: the owner's words that arrived while the delivering run worked.
// A real case: the owner changed a decision at 22:10:25; the Artist run that started at 22:09:40 delivered the design
// at 22:15 without it and moved the idea on. A runner run (actor.session_id, or X-Plania-Run) that delivers after an
// owner decision or note on the idea made since it started gets those words back, and the idea is held on its stage.
// A caller that is not a runner run is never held.
export type OwnerNewer = { since: string; words: string[] };

export async function ownerNewerThanRun(tx: Q, ctx: Pick<Ctx, "actor" | "runSession">, taskId: string): Promise<OwnerNewer | null> {
  const prefix = runPrefixOf(ctx.actor?.session_id) ?? runPrefixOf(ctx.runSession);
  if (!prefix) return null;
  const r = readerOf(tx);
  // The newest run whose id (dashes removed) starts with the prefix.
  const run = (await r.find("agentRuns", {}, { orderBy: [{ column: "queuedAt", desc: true }] })).find((x) => x.id.replace(/-/g, "").startsWith(prefix));
  const since = run?.startedAt ?? run?.queuedAt;
  if (!since) return null;
  const evs = await r.find("events", { taskId, type: [DECISION, "note"], createdAt: gt(since) }, { orderBy: [{ column: "id" }] });
  const mine = evs.filter((e) => isOwnerAgent(e.actor?.agent));
  if (!mine.length) return null;
  // His pick writes a note too (company-idea.ts decisionNote); the note carries the words, the pick is the fallback.
  const notes = mine.filter((e) => e.type === "note").map((e) => String(e.payload?.text ?? e.payload?.note ?? "").trim()).filter(Boolean);
  const words = notes.length ? notes : mine.map((e) => [e.payload?.label, e.payload?.question].filter((x) => typeof x === "string" && x).join(": ")).filter(Boolean);
  return { since: since.toISOString(), words: words.map((w) => w.slice(0, 600)) };
}

// ---- The write.
export type DeliverStageInput = { project: string; key: string; stage: string; data: unknown };

// One change to the idea inside the delivery: its version goes up from the row as it is now, for the delivery may write it twice.
async function changeTask(tx: Q, id: string, patch: Partial<NewRow<"tasks">>): Promise<void> {
  const uow = uowOf(tx);
  const cur = await uow.get("tasks", { id });
  if (cur) await uow.update("tasks", { id }, { ...patch, version: cur.version + 1, updatedAt: uow.now });
}

export async function deliverStage(db: Db, input: DeliverStageInput, ctx: Ctx) {
  const stage = input.stage;
  if (!isDeliverStage(stage)) throw new ToolError("INVALID_FILTER", { field: "stage", hint: `one of ${DELIVER_STAGES.join(", ")} (ready delivers nothing)` });
  const data = checkStageData(stage, input.data);
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    if (t.kind !== "idea") throw new ToolError("FIELD_NOT_ALLOWED", { field: "stage", kind: t.kind, hint: "deliver_stage is for an idea (PREFIX-IDEA<n>)" });
    if (t.status === "Done" || t.status === "Won't do") throw new ToolError("IDEA_CLOSED", { status: t.status });
    const title = STAGE_DOCS[stage].doc;
    // What the owner already decided stays decided in the new doc.
    const delivered = await deliveredFor(tx, t.id);
    const picks = stage === "idea" ? delivered.picks : [];
    // PLA-I102-2: an assumption that names a decision names one the idea stage delivered.
    if (stage !== "idea") {
      const have = delivered.stages.idea?.decisions.length ?? 0;
      const bad = ((data as { assumptions?: StageAssumption[] }).assumptions ?? []).findIndex((a) => a.decision !== undefined && a.decision > have);
      if (bad >= 0) throw new ToolError("ASSUMPTION_DECISION_UNKNOWN", { stage, field: `assumptions[${bad}].decision`, decisions: have, hint: have ? `1 to ${have}: the number of one of the idea stage's decisions, or leave decision out` : "the idea stage delivered no decisions as data: leave decision out" });
    }
    // PLA-I111-2: the idea stage decides the route: the server's proposal against what the PO sent. Refusals store nothing.
    const route = stage === "idea" ? await routeOfDelivery(tx, p, t, data as IdeaData) : null;
    const existing = await readerOf(tx).get("docs", { taskId: t.id, title });
    const d = await putDoc(tx, emit, ctx, p.id, t, { title, markdown: renderStageDoc(stage, data, picks), version: existing?.version });
    if (route?.decided) await writeRoute(tx, emit, ctx, t, route.decided);
    // PLA-I92-10 (F-7): the idea stage names the idea. Its title was the start of the owner's raw sentence (in any
    // language); his words stay in owner_words and the scope.
    const name = stage === "idea" ? ((data as IdeaData).title ?? null) : null;
    const renamed = !!name && name !== t.title;
    if (renamed) await changeTask(tx, t.id, { title: name });
    await emit(DELIVERED, t, { stage, data, doc_version: d.version });
    // PLA-149: owner words newer than this run hold the idea here and wake its agent again with them.
    const late = await ownerNewerThanRun(tx, ctx, t.id);
    if (late) {
      const reason = say(STAGE_DOC_WORDS).late(late.words.map((w) => `«${w}»`).join(" ")).slice(0, 2000);
      let wake: string = "none";
      if (t.stage === stage) {
        // Loaded here: the runner's modules import this one.
        const { agentOfCtx, queueWake } = await import("../runner/events.js");
        const agent = await agentOfCtx(tx, ctx);
        const w = await queueWake(tx, p, { id: t.id, key: t.key }, { agent, taskKey: t.key, reason }, DELIVERED);
        // "coalesced": the run is still live, and its absorbed reasons queue it again when it ends (runner.ts).
        wake = w.kind === "queued" ? "queued" : w.reason;
      }
      return {
        key: t.key,
        stage: t.stage,
        delivered: stage,
        doc: docSummary(d),
        ...(renamed ? { title: name } : {}),
        owner_newer: { ...late, wake },
        warning: `the owner wrote on this idea after your run started (${late.since}); do not move the stage: read get_task, fold his words in and deliver again from the next run. A set_task stage move from this run is refused (IDEA_OWNER_NEWER).`,
      };
    }
    // PLA-I73-6: a plan that starts with a skeleton starts building it now, before «Constrúyelo».
    const early = stage === "planning" ? await startEarlySkeleton(tx, emit, p, t, data as PlanningData, d.version) : null;
    // PLA-I111-2: the next stage on the idea's route (the full path when it has none).
    const routeNow = route?.decided ? route.decided.route : t.route;
    const next = t.stage === stage ? nextOnRoute(routeNow, stage) : undefined;
    const bumped = (renamed ? 1 : 0) + (route?.decided ? 1 : 0);
    return {
      key: t.key,
      stage: t.stage,
      delivered: stage,
      doc: docSummary(d),
      ...(renamed ? { title: name } : {}),
      ...(early ? { early_skeleton: early } : {}),
      ...(route ? routeReply(route) : {}),
      ...(next ? { next: `set_task {key: "${t.key}", stage: "${next}", version: ${t.version + bumped}} moves it on` } : {}),
    };
  });
}

// ---- PLA-I111-2: the route an idea delivery decides.
type RouteOfDelivery = { proposed: ReturnType<typeof proposeRoute>; decided: RouteDecision | null };

/** The server's proposal for this idea and the PO's route checked against it (null decided: none sent, full path). */
async function routeOfDelivery(tx: Q, p: { id: string }, t: { id: string; title: string; scope: string | null; ownerWords: string | null; stage: string | null }, data: IdeaData): Promise<RouteOfDelivery> {
  const n = await readerOf(tx).count("taskImages", { taskId: t.id });
  // PLA-I111-6: a project whose routes missed too often lately proposes Design by default.
  const { designByDefaultFor } = await import("./route-record.js");
  const proposed = proposeRoute({ text: [t.title, t.ownerWords, t.scope, data.problem, data.title].filter(Boolean).join("\n"), images: n, designByDefault: await designByDefaultFor(tx, p.id) });
  const missing: Missing[] = [];
  const decided = decideRoute({ touches: data.touches, route: data.route }, proposed, (field, hint) => void missing.push({ field, hint }));
  if (missing.length)
    throw new ToolError("STAGE_REQUIREMENTS_MISSING", { stage: "idea", doc: STAGE_DOCS.idea.doc, missing: missing.map((m) => m.field), fix: Object.fromEntries(missing.map((m) => [m.field, m.hint])), hint: `fill ${missing.map((m) => m.field).join(", ")} and call deliver_stage again with the whole data; nothing was stored` });
  // The idea already sits on a stage the new route would leave out.
  if (decided && t.stage && !routeOf(decided.route).includes(t.stage as never))
    throw new ToolError("ROUTE_CONTRADICTS", { field: `route.${t.stage}`, proposed, hint: `the idea is on ${t.stage} now: a route cannot skip the stage it sits on` });
  return { proposed, decided };
}

/** Store the route, and say so: route.decided, plus one stage.skipped with its reason for each stage it leaves out. */
async function writeRoute(tx: Q, emit: Emit, ctx: Ctx, t: { id: string; key: string }, r: RouteDecision): Promise<void> {
  await changeTask(tx, t.id, { route: r.route });
  const { agentOfCtx } = await import("../runner/events.js");
  const { roleOf } = await import("../runner/limits.js");
  const agent = ctx.human ? null : await agentOfCtx(tx, ctx);
  const by = ctx.human ? "owner" : agent ? roleOf(agent) : "product-owner";
  await emit(ROUTE_DECIDED, t, { touches: r.touches, route: routeOf(r.route), research: r.research, design: r.design, proposed: r.proposed, by });
  for (const stage of skippedOf(r.route)) await emit(STAGE_SKIPPED, t, { stage, why: r[stage].why, by });
}

function routeReply(r: RouteOfDelivery) {
  if (!r.decided)
    return { route_proposed: { touches: r.proposed.touches, research: r.proposed.research, design: r.proposed.design }, route_hint: "no route sent: the idea keeps the full path. Send touches and route {research, design} with this delivery to confirm the proposal or change it with a reason" };
  return { route: routeOf(r.decided.route), skipped: skippedOf(r.decided.route), touches: r.decided.touches };
}

type ActorIn = { agent?: string; session_id: string; machine?: string; model?: string };
type WriteCtx = (tool: string, input: { actor: ActorIn; request_id?: string; verbose?: boolean }, identity: Identity | undefined) => Ctx;

export const registerStageTools = (
  server: McpServer,
  host: { db: Db; identity: Identity | undefined; writeCtx: WriteCtx; actor: z.ZodType; request_id: z.ZodType; run: (fn: () => Promise<unknown>) => Promise<CallToolResult>; write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false } },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, write } = host;
  server.registerTool(
    "deliver_stage",
    {
      description: [
        "Deliver an idea's stage as data. Plania checks it, writes the stage doc for you (same title and headings as before, so do not also attach_doc it) and keeps the data for the owner's screen. Then move the idea with set_task stage.",
        "stage idea: data {title, problem, who, why_now, decisions}. title: the idea's short name in the owner's plain words and language (8 words at most, no keys); it renames the idea (his own words are kept). decisions are the open questions you would otherwise ask (0 to 6): each {question, options (2 to 4 short labels), recommended (0-based index), why}. Nothing waits: your recommended option is assumed, the owner can change it on their screen, and a change sends the idea back to you with his note. Mark each decision importance (low|high: how much the idea depends on it) and evidence (low|high: whether anything backs it). PLA-I111-2, the route: touches (screen|behaviour|internal: what the change touches) and route {research: {needed, why}, design: {needed, why}}: the stops this idea needs. Plania proposes one from the idea's words and the owner's pictures (the reply's route_proposed when you send none); without a route the idea keeps the full path. A stop with needed false needs why, in the owner's words: it is shown on his screen as the reason the stop was skipped. Skipping design with touches screen is ROUTE_CONTRADICTS, and so is skipping it on an idea Plania reads as a screen unless why names the code you read (files or paths). The reply's next names the next stage on the route.",
        "stage research: data {learned: [..], options: [{title, text}] (2 to 4), recommendation: {option (0-based index), why}, unknowns: [..] (may be empty)}.",
        "stage design: data {approach, scope: [..], out_of_scope: [at least one thing it will not do]}. PLA-I119: the first round shows the owner every option you drew: options [{group (the group its frames carry in attach_frames: A, B, C), name, line (what it is and what it gives up)}] and recommended (the group you recommend); approach, scope and out_of_scope describe the recommended one. The owner picks an option (maybe with notes on frames of any option) or likes the recommended one. A later round draws only the option he picked and answers each of his notes: answers [{note (the 1-based number in his note), done (true when you did it), text (what changed, or why not)}].",
        `stage planning: data {steps (1 to ${MAX_STEPS}): [{title, done_when, try_it, work_type code|ops|research|bug|debt, esqueleto? (first step only: the module's tables, names, sample data and empty screens), depends_on? (earlier steps, 0-based), files? (globs it touches), effort? low|medium|high, cambio (code, bug and debt steps, required: se_ve when the owner sees something change on a screen after this step; se_comporta when the app does something new with no screen of its own, a mail, an export, a nightly job, with prueba: how to check it in plain words; no_se_ve for logic, data, rules or a skeleton that shows nothing new; the older se_ve true/false is still read as se_ve/no_se_ve), muestra? (its «Pruébalo» as finish's muestra: required when cambio is se_ve, every view with scroll, the CSS selector of the part that changes; absent when no_se_ve; optional when se_comporta)}], risks: [..], size (optional, one line)}. Only se_ve steps ask the owner to look at photos; a no_se_ve step lands on green checks. Steps that depend only on the skeleton and share no files run at the same time; the ticket of each step gets its blocked_by and areas from the plan when the PO files none, and its muestra at finish when Taller passes none. done_when states something a person can see or check; try_it says what someone can try once that step lands.`,
        `research, design and planning also take assumptions (optional, at most ${MAX_ASSUMPTIONS}): [{question, answer, decision?}], each assumption your stage relies on and the answer you take; decision is the 1-based number of the idea stage's decision it restates (a number the idea lacks is ASSUMPTION_DECISION_UNKNOWN). Restate every idea decision your stage relies on with the answer you actually use; when you change one, say the new answer here: the owner's screen shows where the stages disagree.`,
        `research and design also take sources (optional, at most ${MAX_SOURCES}): [{kind pedido|app|web|diseno, line (what it is and says, one line), url? (http or https), secondhand? (true when the page only reports what someone else said), parts? (problem|who|proposal|inout|look: the parts of the idea it supports)}]; the owner sees them numbered beside the idea.`,
        `Limits in characters: problem ${LIM.problem}, who and why_now ${LIM.who}; learned and unknowns items ${LIM.learned} (12 at most), option text and recommendation why ${LIM.option}; approach ${LIM.approach}; scope, out_of_scope and risks items ${LIM.item} (12 at most); done_when and try_it ${LIM.done_when}. Over a limit is INVALID_FILTER {field, max, sent, fix}: shorten that field and send again; detail goes in a doc, not in the stage.`,
        'Every field goes inside data, never beside it. Example: {"project":"tienda","key":"TND-IDEA3","stage":"design","data":{"approach":"Una lista de pedidos con un filtro por fecha arriba.","scope":["Filtrar por fecha"],"out_of_scope":["Exportar a Excel"]}}.',
        "Refusals store nothing: STAGE_REQUIREMENTS_MISSING lists every field to fix (missing) with how (fix): empty or filler text (TBD, n/a), a done_when that only says it works, no out_of_scope, a step without try_it. INVALID_FILTER names one malformed field. Send the whole data again; a new delivery replaces the doc.",
        "Plain words for the owner: no ticket keys or branch names in questions, labels or steps.",
        "PLA-149: when the owner decided or wrote on the idea after your run started, the reply carries owner_newer {since, words} and a warning instead of next: the idea stays on its stage (set_task stage from this run is IDEA_OWNER_NEWER) and you are woken again with his words.",
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        project: z.string().min(1),
        key: z.string().min(1).max(40).describe("The idea's key"),
        stage: z.enum(DELIVER_STAGES),
        data: z.record(z.string(), z.unknown()).describe("The stage's fields, as the description lists them, inside this object (e.g. design: {approach, scope, out_of_scope})"),
      },
      annotations: write,
    },
    (raw) =>
      run(() => {
        const input = raw as DeliverStageInput & { actor: ActorIn; request_id?: string };
        return deliverStage(db, input, writeCtx("deliver_stage", input, identity));
      }),
  );
};

// PLA-I73-6: when the plan's first step is the skeleton and the project builds early (settings.velocidad
// .esqueleto_temprano, on by default), Taller is woken on the idea itself to build that step on the idea's branch.
// Step 1's ticket starts from that branch if the plan is still this version (src/runner/stack.ts earlyBaseOf).
export const EARLY_REASON = (idea: string, branch: string) =>
  `early skeleton for ${idea}: its plan is delivered and step 1 is the skeleton. Before the owner says «Constrúyelo», build only that step in this workspace (branch ${branch}): read the idea (get_task ${idea}) and its Plan doc, then make the tables and migrations, the names, the sample data and the empty screens it lists. There is no ticket yet: do not call start, claim or finish, and open no PR. Commit and push the branch, run the related tests, and end with your thread line. Step 1's ticket will start from this branch. If the plan changes, a new wake says so: rework the branch for the new plan.`;

async function startEarlySkeleton(tx: Q, emit: Emit, p: { id: string; slug: string; settings: ProjectSettings }, t: { id: string; key: string; promotedTo: string | null; createdAt: Date }, data: PlanningData, docVersion: number): Promise<string | null> {
  if (!data.steps[0]?.esqueleto || t.promotedTo) return null;
  const { velocidadOf } = await import("../runner/velocidad.js");
  if (!velocidadOf(p.settings).esqueleto_temprano) return null;
  // PLA-I92-5: an idea from before the project's last pause that the owner has not written on since gets no early
  // skeleton (guided test 7: an old idea a resume walked forward got 26 minutes of Taller nobody asked for).
  if (await untouchedSincePause(tx, p.id, t)) return null;
  // Loaded here: the runner's modules import this one.
  const { queueWake, serviceAgent } = await import("../runner/events.js");
  const { branchFor } = await import("../runner/worktree.js");
  const { workPatternOf } = await import("../camino/store.js");
  const taller = await serviceAgent(tx, "taller", { id: p.id, slug: p.slug });
  if (!taller) return null;
  const branch = branchFor(t.key, await workPatternOf(tx as never, p.id));
  const w = await queueWake(tx, p as never, { id: t.id, key: t.key }, { agent: taller, taskKey: t.key, reason: EARLY_REASON(t.key, branch) }, DELIVERED);
  if (w.kind !== "queued" && !w.existingRunId) return null;
  await emit("esqueleto.temprano", { id: t.id, key: t.key }, { doc_version: docVersion, branch });
  return branch;
}

// PLA-I92-5: the idea was made before the project's last pause and the owner has written nothing on it since (a Visto, a
// pick, a note, «Constrúyelo»): the same rule the loop uses to leave an old idea where it is (ideaUntouchedSince).
async function untouchedSincePause(tx: Q, projectId: string, t: { id: string; createdAt: Date }): Promise<boolean> {
  const r = readerOf(tx);
  const [pause] = await r.find("events", { projectId, type: "project.runs_paused" }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  if (!pause) return false;
  const pausedAt = pause.createdAt.getTime();
  const touches = await r.find("events", { taskId: t.id, createdAt: gte(pause.createdAt) });
  const { ideaUntouchedSince } = await import("../runner/loop/model.js");
  return ideaUntouchedSince({ createdAt: t.createdAt.getTime(), ownerTouchedAt: touches.some((e) => isOwnerAgent(e.actor?.agent)) ? pausedAt : null }, pausedAt);
}
