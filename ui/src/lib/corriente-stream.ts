// PLA-I62-2: the stream (board A1). One lane per project, seven columns by stage. Pure: test/i62-corriente-ui.test.ts
// calls it with fixtures. What goes where:
//   ideas      (GET /api/projects tasks, kind idea, open, not promoted) by stage: idea, research, design, planning,
//              ready → Idea, Investigación, Diseño, Plan, Lista.
//   pasos      the company read's board (tablero, each ticket's etapa) when it has one, else the ticket's status:
//              ready, waiting or blocked → Lista; building or sent back → Construcción; QA, review, te toca and
//              merged-not-published → Revisión. Published and done leave the stream; postponed ones are not drawn.
//              A paso that waits on a teammate or on publication is a grey dot.
//   agents     a teammate whose run is live (state running), on the column of what it works on.
//   te toca    each pending decision of the project, on the column of what it is about, plus (PLA-368) every other
//              thing the project's orbits put in Te toca with no decision behind it (a request ready for
//              «Constrúyelo», a stuck «Constrúyelo», a plan nobody started, a request nobody took, Cerrar…), from
//              the same rule (cosasOf), so the orbits, this stream and Plania Light agree on what waits on the owner.
import type { Decision, OrgMember, OrgProject, ProjectTicket } from "./api";
import type { StreamSummary, StreamTask } from "./types";
import { pending } from "./v2";
import { seatName } from "./corriente";
import { cosasOf, doingWords, type Parada, type Palanca } from "./cosas";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export const COLUMNS = ["idea", "investigacion", "diseno", "plan", "lista", "construccion", "revision"] as const;
export type Column = (typeof COLUMNS)[number];

// PLA-I2-10: the stream's words in both languages. COLUMN_NAME keeps the Spanish for callers that read the constant.
export const STREAM_WORDS = defineWords({
  es: {
    columns: {
      idea: "Idea",
      investigacion: "Investigación",
      diseno: "Diseño",
      plan: "Plan",
      lista: "Lista",
      construccion: "Construcción",
      revision: "Revisión",
    } as Record<Column, string>,
    acceptRef: (ref: string) => `Aceptar ${ref}`,
    accept: "Aceptar",
    approvePlan: "Aprobar el plan",
    reviewLesson: "Revisar una lección",
    choose: "Elegir",
    answer: "Responder",
    reviewFile: "Revisar el archivo",
    doStep: "Hacer un paso",
    publish: "Publicar",
    lever: { construir: "Constrúyelo", empezar: "Empezar", despertar: "Despertar", reenviar: "Reenviar", cerrar: "Cerrar", entregar: "Entregar", responder: "Responder", jugada: "Dar el paso" } as Partial<Record<Palanca["kind"], string>>,
    companyStopped: "La compañía está detenida.",
    nobodyWorks: "Nadie trabaja ahora.",
    // Masculine (agente) and feminine (entrega, cosa) number words, 0 to 10.
    num: ["Ningún", "Un", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve", "Diez"],
    numF: ["Ninguna", "Una", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve", "Diez"],
    agentsWorking: (num: string, n: number) => `${num} ${n === 1 ? "agente trabajando" : "agentes trabajando"}.`,
    deliveriesWait: (num: string, n: number) => `${num} ${n === 1 ? "entrega te espera" : "entregas te esperan"}.`,
    thingsWait: (num: string, n: number) => `${num} ${n === 1 ? "cosa te espera" : "cosas te esperan"}.`,
  },
  en: {
    columns: {
      idea: "Idea",
      investigacion: "Research",
      diseno: "Design",
      plan: "Plan",
      lista: "Ready",
      construccion: "Building",
      revision: "Review",
    },
    acceptRef: (ref: string) => `Accept ${ref}`,
    accept: "Accept",
    approvePlan: "Approve the plan",
    reviewLesson: "Review a lesson",
    choose: "Choose",
    answer: "Answer",
    reviewFile: "Review the file",
    doStep: "Do a step",
    publish: "Publish",
    lever: { construir: "Build it", empezar: "Start", despertar: "Wake it", reenviar: "Resend", cerrar: "Close", entregar: "Deliver", responder: "Answer", jugada: "Take the step" },
    companyStopped: "The company is stopped.",
    nobodyWorks: "Nobody is working now.",
    num: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"],
    numF: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"],
    agentsWorking: (num: string, n: number) => `${num} ${n === 1 ? "agent working" : "agents working"}.`,
    deliveriesWait: (num: string, n: number) => `${num} ${n === 1 ? "delivery waits for you" : "deliveries wait for you"}.`,
    thingsWait: (num: string, n: number) => `${num} ${n === 1 ? "thing waits for you" : "things wait for you"}.`,
  },
});
export const COLUMN_NAME: Record<Column, string> = STREAM_WORDS.es.columns;
export const columnName = (col: Column, language: Language = getLanguage()): string => words(STREAM_WORDS, language).columns[col];

export const STAGE_COL: Record<string, Column> = { idea: "idea", research: "investigacion", design: "diseno", planning: "plan", ready: "lista" };
export const ETAPA_COL: Record<string, Column | null> = {
  lista: "lista",
  en_espera: "lista",
  bloqueado: "lista",
  sin_dueno: "lista",
  construyendo: "construccion",
  devuelto: "construccion",
  en_qa: "revision",
  en_revision: "revision",
  te_toca: "revision",
  integrado: "revision",
  despues: null,
  pospuesto: null,
  publicado: null,
  hecho: null,
};
const STATUS_COL: Record<string, Column | null> = { Ready: "lista", Blocked: "lista", "In progress": "construccion", "In review": "revision", "Needs owner": "revision" };
const ROLE_COL: Record<string, Column> = { "product-owner": "plan", research: "investigacion", artist: "diseno", taller: "construccion", qa: "revision" };
const GREY_ETAPAS = new Set(["en_espera", "bloqueado", "integrado", "en_qa"]);
export const CLOSED = new Set(["Done", "Released", "Merged", "Won't do", "Cancelled"]);

export type Work = { key: string; title: string; grey: boolean };
// activity (PLA-I88-8): what the run is doing now (tests, the PR…), when the step's stage says it; else null.
export type LaneAgent = { agent: string; seat: string; key: string | null; doing: string; col: Column; activity: string | null };
/**
 * Something that waits on the owner in a lane: a pending decision, or (PLA-368, decision null) a thing of the
 * project's Te toca with no decision behind it, named by its key, its title and the lever that moves it.
 */
// since: when it started waiting on him (the decision's time, or the thing's), null when nobody can tell.
export type LaneYou = { id: string; title: string; col: Column; verb: string; decision: Decision | null; key: string | null; lever: Palanca["kind"] | null; since?: string | null };
export type Lane = {
  slug: string;
  title: string;
  paused: boolean;
  next: string | null;
  cells: Record<Column, Work[]>;
  agents: LaneAgent[];
  you: LaneYou[];
  /** Why nobody works here, when nobody does and the server says why. */
  idle: { text: string; action: { label: string; href: string } | null } | null;
  /** How fast its light moves: quick while someone works, slow when it is quiet, none when paused. */
  pace: "live" | "still" | "off";
};

const emptyCells = (): Record<Column, Work[]> => ({ idea: [], investigacion: [], diseno: [], plan: [], lista: [], construccion: [], revision: [] });

function ticketsOf(p: OrgProject): ProjectTicket[] {
  const t = p.tablero;
  if (!t) return [];
  return [...t.initiatives.flatMap((i) => i.tickets), ...t.loose];
}

/** The verb on a te toca rhombus: what the owner does there. */
export function youVerb(d: Decision, language: Language = getLanguage()): string {
  const w = words(STREAM_WORDS, language);
  switch (d.kind) {
    case "deliverable":
    case "pr":
      return d.ref ? w.acceptRef(d.ref) : w.accept;
    case "plan":
      return w.approvePlan;
    case "proposal":
      return w.choose;
    case "question":
      return w.answer;
    case "step":
    case "action":
      return d.file_step ? w.reviewFile : w.doStep;
    case "release":
      return w.publish;
    case "leccion":
      return w.reviewLesson;
  }
}

export function laneOf(p: OrgProject, summary: StreamSummary | undefined, decisions: Decision[], companyPaused = false, language: Language = getLanguage()): Lane {
  const cells = emptyCells();
  const where = new Map<string, Column>();
  // Ideas by stage.
  for (const t of summary?.tasks ?? []) {
    if (t.kind !== "idea" || t.status !== "Open" || t.promoted_to) continue;
    const col = STAGE_COL[t.stage ?? "idea"] ?? "idea";
    cells[col].push({ key: t.key, title: t.title, grey: false });
    where.set(t.key, col);
  }
  // Pasos: the board's stage when the company read has it, else the status.
  const board = ticketsOf(p);
  const activity = new Map(board.flatMap((t) => (t.etapa.doing ? [[t.key, doingWords(t.etapa.doing, language)] as const] : [])));
  if (board.length) {
    for (const t of board) {
      const col = ETAPA_COL[t.etapa.etapa];
      if (!col) continue;
      cells[col].push({ key: t.key, title: t.title, grey: GREY_ETAPAS.has(t.etapa.etapa) });
      where.set(t.key, col);
    }
  } else {
    for (const t of summary?.tasks ?? ([] as StreamTask[])) {
      if (t.kind !== "ticket" || CLOSED.has(t.status)) continue;
      const col = STATUS_COL[t.status];
      if (!col) continue;
      cells[col].push({ key: t.key, title: t.title, grey: t.status === "Blocked" });
      where.set(t.key, col);
    }
  }
  const paused = p.paused || p.light === "paused";
  const live = !paused && !companyPaused;
  const agents: LaneAgent[] = live
    ? p.team
        .filter((m: OrgMember) => m.state === "running")
        .map((m) => {
          const key = m.now?.ticket ?? null;
          const col: Column = (key ? where.get(key) : undefined) ?? ROLE_COL[m.role] ?? "construccion";
          return { agent: m.agent, seat: seatName(m.role), key, doing: m.now?.title ?? "", col, activity: (key && activity.get(key)) || null };
        })
    : [];
  const you: LaneYou[] = decisions
    .filter((d) => d.project === p.slug && pending(d))
    .map((d) => {
      const col: Column =
        d.kind === "deliverable" || d.kind === "pr" || d.kind === "release"
          ? "revision"
          : d.kind === "plan" || d.kind === "proposal"
            ? "plan"
            : d.kind === "question"
              ? ((d.ref ? where.get(d.ref) : undefined) ?? "plan")
              : ((d.ref ? where.get(d.ref) : undefined) ?? "construccion");
      return { id: d.id, title: d.title, col, verb: youVerb(d, language), decision: d, key: d.ref ?? null, lever: null, since: d.at };
    });
  you.push(...ownerThingsOf(p, decisions, companyPaused, language));
  // Te toca already speaks for a project that waits on the owner.
  const idle = live && agents.length === 0 && p.light_reason && p.light !== "ok" && p.light !== "needs_owner" && !you.length ? p.light_reason : null;
  return {
    slug: p.slug,
    title: p.title,
    paused,
    next: p.next?.key ?? null,
    cells,
    agents,
    you,
    idle,
    pace: !live ? "off" : agents.length ? "live" : "still",
  };
}

/** Where a thing's thread stands, as a column of the stream. */
export const PARADA_COL: Record<Parada, Column> = {
  buzon: "idea",
  entendido: "idea",
  investigacion: "investigacion",
  diseno: "diseno",
  plan: "plan",
  lista: "lista",
  valvula: "lista",
  construccion: "construccion",
  publicado: "revision",
};

/**
 * PLA-368: what the project's orbits put in Te toca (cosasOf, the same rule) that no pending decision stands for. The
 * decisions are already in the lane; Publicar rides on the release decision. Without the project's ficha read the
 * owner's own requests stand in for its ideas, as on the orbits while that read loads.
 */
export function ownerThingsOf(p: OrgProject, decisions: Decision[], companyPaused = false, language: Language = getLanguage()): LaneYou[] {
  const w = words(STREAM_WORDS, language);
  const toca = cosasOf({ p, decisions, ficha: null, companyPaused }, language).grupos.find((g) => g.grupo === "toca")?.cosas ?? [];
  return toca
    .filter((c) => c.decisions.length === 0 && c.tipo !== "publicar")
    .map((c) => ({
      id: `${p.slug}:${c.key}`,
      title: c.title,
      col: PARADA_COL[c.hilo.at] ?? "construccion",
      verb: (c.palanca && w.lever[c.palanca.kind]) || w.doStep,
      decision: null,
      key: c.key === "jugada" ? null : c.key,
      lever: c.palanca?.kind ?? null,
      since: c.since,
    }));
}

export type Totals = { revision: number; open: number; done: number };
/** The company's three totals, from the per-project counts that already arrive. */
export function totalsOf(projects: OrgProject[], summaries: StreamSummary[] | undefined): Totals {
  const all = summaries ?? [];
  return {
    revision: all.reduce((n, s) => n + revisionOf(s), 0),
    open: projects.reduce((n, p) => n + p.work.open, 0),
    done: all.reduce((n, s) => n + doneOf(s), 0),
  };
}

// PLA-74: the slim read brings the counts (closed tickets are not in it); a full row list is counted.
const tickets = (s: StreamSummary) => s.tasks.filter((t) => t.kind === "ticket");
export const doneOf = (s: StreamSummary): number => s.done ?? tickets(s).filter((t) => t.status === "Done" || t.status === "Released" || t.status === "Merged").length;
const revisionOf = (s: StreamSummary): number => s.revision ?? tickets(s).filter((t) => t.status === "In review").length;


/** The headline: what moves now, then (amber) what waits on the owner. */
export function headlineOf(lanes: Lane[], decisions: Decision[], companyPaused: boolean, language: Language = getLanguage()): { now: string; you: string | null } {
  const w = words(STREAM_WORDS, language);
  const word = (n: number, fem: boolean) => (n <= 10 ? (fem ? w.numF : w.num)[n]! : String(n));
  const working = lanes.reduce((n, l) => n + l.agents.length, 0);
  const now = companyPaused ? w.companyStopped : working === 0 ? w.nobodyWorks : w.agentsWorking(word(working, false), working);
  const waiting = decisions.filter(pending);
  // PLA-368: and what waits on him with no decision behind it (a request ready for «Constrúyelo»…).
  const things = lanes.reduce((n, l) => n + l.you.filter((y) => !y.decision).length, 0);
  const n = waiting.length + things;
  if (!n) return { now, you: null };
  const deliveries = waiting.filter((d) => d.kind === "deliverable" || d.kind === "pr").length;
  if (deliveries === n) return { now, you: w.deliveriesWait(word(n, true), n) };
  return { now, you: w.thingsWait(word(n, true), n) };
}

/** Lanes stay put (by name) so the stream does not jump while it moves; paused projects go last. */
export function lanesOf(projects: OrgProject[], summaries: StreamSummary[] | undefined, decisions: Decision[], companyPaused = false, language: Language = getLanguage()): Lane[] {
  const bySlug = new Map((summaries ?? []).map((s) => [s.slug, s]));
  const lanes = projects.map((p) => laneOf(p, bySlug.get(p.slug), decisions, companyPaused, language));
  return lanes.sort((a, b) => Number(a.paused) - Number(b.paused) || a.title.localeCompare(b.title, "es"));
}

/** The project a key belongs to: the one whose tasks hold it, else the one whose keys share its prefix. */
export function projectOfKey(key: string, summaries: StreamSummary[] | undefined): string | null {
  const all = summaries ?? [];
  const exact = all.find((s) => s.tasks.some((t) => t.key === key));
  if (exact) return exact.slug;
  const prefix = key.split("-")[0];
  return all.find((s) => s.prefix === prefix || s.tasks.some((t) => t.key.split("-")[0] === prefix))?.slug ?? null;
}
