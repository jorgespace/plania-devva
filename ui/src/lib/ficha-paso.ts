// PLA-I94-5 (PLA-IDEA44, canvas pass 2): a step's page inside the initiative ficha, its Docs page and the address an
// old step link lands on, as data. The step: its place («Paso 2 de 4 · PR #306 · abierto · 50 min»), what makes it
// done and how to try it (the plan's step, else the ticket's checks), where its time went, its Probador photos as a
// numbered list with Antes / Después, and, when it has none, why and how it was verified. Pure, tested without a
// browser (test/i94-paso.test.ts).
import type { Decision, IdeaDetail, IdeaPlanStep, ProbadorRead, ProjectTicket } from "./api.js";
import { barsOf, duracion, type CronoBar } from "./cronometro.js";
import { seatName } from "./corriente.js";
import { words } from "./i18n.js";
import { FICHA_PASO_WORDS } from "./ficha-paso-words.js";
import { FICHA_RIEL_WORDS } from "./ficha-riel-words.js";
import type { PageId, Riel, RielIcon, RielStep } from "./ficha-riel.js";

const w = () => words(FICHA_PASO_WORDS);

// PLA-I101-5: waived, a check nobody proved (the owner or the team let it go): its reason, never a green dot.
// PLA-I105-3: waiting, a visual item the delivery's photos will close.
export type ListoItem = { text: string; done: boolean | null; waived?: string; waiting?: true };
export type PasoView = {
  key: string;
  n: number;
  total: number;
  title: string;
  icon: RielIcon;
  eye: string;
  chip: { tone: RielIcon; text: string };
  pr: { number: number; url: string; state: string } | null;
  /** Waits on the owner: the page shows Aceptar / Pedir cambios / Preguntar. */
  waits: boolean;
  listo: ListoItem[];
  /** PLA-I106-2: how many of the step's own checks are proved («1 de 3 comprobados»); null when «Listo cuando» is
   *  the plan's paragraph. */
  count: { done: number; total: number } | null;
  probar: string | null;
  time: string | null;
  bars: CronoBar[];
  evidence: { kind: string; cite: string }[];
  /** PLA-303: once it went into the test copy by itself (nobody clicked Aceptar): that, with the time. */
  sola: string | null;
  /** PLA-I107-4: delivered (In review or later), whatever colour the rail gives it: its photos are not «still to come». */
  delivered?: boolean;
};

const DELIVERED = ["In review", "Merged", "Released", "Done"];
/** PLA-I107-4: a status past delivery. */
export const deliveredStatus = (status: string | null | undefined): boolean => !!status && DELIVERED.includes(status);

/** The plan's step for a step of the initiative: by its phase, else by its place. */
export function planStepOf(d: Pick<IdeaDetail, "plan">, phase: number | null, n: number): IdeaPlanStep | null {
  const steps = d.plan?.steps ?? [];
  return (phase && steps[phase - 1]) || steps[n - 1] || null;
}

/** The step's page, or null when the key is not a step of this initiative. checks: the ticket's own, once read. fmt
 *  writes a time as the rail does (PLA-303: when the step went in by itself); without it that line is left out. */
export function pasoOf(
  d: Pick<IdeaDetail, "built" | "plan">,
  riel: Pick<Riel, "steps" | "total">,
  key: string,
  checks: { text: string; done: boolean; waived?: unknown; waiting_photos?: boolean }[] | null = null,
  fmt: ((iso: string) => string) | null = null,
  pasos: readonly string[] | null = null,
): PasoView | null {
  const s: RielStep | undefined = riel.steps.find((x) => x.key === key);
  const b = d.built?.steps.find((x) => x.key === key);
  if (!s || !b) return null;
  const r = words(FICHA_RIEL_WORDS);
  const plan = planStepOf(d, b.phase, s.n);
  const c = d.built?.tiempo?.steps.find((x) => x.key === key) ?? null;
  const time = c?.start ? duracion(c.ms) : null;
  const pr = b.pr;
  const eye = [r.eyebrow.paso(s.n, riel.total), pr ? r.pr(pr.number) : null, pr ? (w().prState[pr.state] ?? null) : null, time].filter(Boolean).join(" · ");
  // PLA-I106-2: the step's own checks come first, each with its state; the plan's paragraph only when it has none.
  const own: ListoItem[] = (checks ?? []).map((k) => (k.waived ? { text: k.text, done: false, waived: waivedWhy(k.waived) } : k.waiting_photos && !k.done ? { text: k.text, done: false, waiting: true as const } : { text: k.text, done: k.done }));
  const listo: ListoItem[] = own.length ? own : plan?.done_when?.trim() ? [{ text: plan.done_when.trim(), done: null }] : [];
  return {
    key,
    n: s.n,
    total: riel.total,
    title: s.full,
    icon: s.icon,
    eye,
    chip: { tone: s.icon, text: (s.meta ?? "").split(" · ")[0] ?? "" },
    pr,
    waits: s.icon === "you",
    listo,
    count: own.length ? { done: own.filter((x) => x.done === true).length, total: own.length } : null,
    // PLA-I101-5: the plan's «Pruébalo», else the three ways to try it the delivery's sample carries.
    probar: plan?.try_it?.trim() || probarOf(pasos),
    time,
    bars: c ? barsOf(c.totals) : [],
    evidence: (d.built?.evidence ?? []).filter((e) => e.key === key).map((e) => ({ kind: e.kind, cite: e.cite })),
    sola: solaLine(b.sola_at ?? null, fmt),
    delivered: deliveredStatus(b.status),
  };
}

/** PLA-I101-5: a waived check's reason, as stored (an older read gives only true). */
export function waivedWhy(w: unknown): string {
  const r = typeof w === "object" && w && "reason" in w ? (w as { reason?: unknown }).reason : null;
  return typeof r === "string" ? r.trim() : "";
}

/** PLA-I101-5: the sample's ways to try it, one line each. */
export function probarOf(pasos: readonly string[] | null | undefined): string | null {
  const xs = (pasos ?? []).map((x) => x.trim()).filter(Boolean);
  return xs.length ? xs.map((x, i) => `${i + 1}. ${x}`).join("\n") : null;
}

/** PLA-303: «Entró solo a la copia de prueba (hoy 14:32)…» for a step whose PR went in by itself; null otherwise. */
export function solaLine(at: string | null | undefined, fmt: ((iso: string) => string) | null): string | null {
  return at && fmt ? w().entroSola(fmt(at)) : null;
}

/** PLA-303: when a step's PR last went into the test copy by itself, from its log (pr.merged by the switch or the
 *  asking level); null when its newest merge was someone's click, or there is none. */
export function soloAtOf(log: { type: string; at: string; payload: Record<string, unknown> }[] | null | undefined): string | null {
  const merged = (log ?? []).filter((e) => e.type === "pr.merged").sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  return merged && (merged.payload.by === "auto" || merged.payload.by === "po" || merged.payload.by === "level") ? merged.at : null;
}

// ---- photos

/** Why a step shows no photos, and how it was verified, in two short lines.
 * PLA-I107-4: note is the delivery's own reason its photos are missing (photos_note, PLA-328), said as it is once the
 * step is delivered; a step in review counts as delivered.
 * PLA-I109-3: the photos are the builder's, taken before finish; nothing takes them after, so there is no «taking»,
 * no failed pass and no retake to offer. */
export function sinFotosOf(r: Pick<ProbadorRead, "muestra" | "toca_pantalla"> | null | undefined, p: Pick<PasoView, "icon" | "evidence" | "delivered">, opts: { error?: boolean; note?: string | null } = {}): { why: string; how: string | null } {
  const x = w().why;
  if (opts.error) return { why: x.readError, how: null };
  const delivered = p.icon === "you" || p.icon === "ok" || p.delivered === true;
  if (delivered && opts.note?.trim()) return { why: plain(opts.note.trim()), how: null };
  // PLA-I105-4: «no cambia ninguna pantalla» only when that is known (toca_pantalla false).
  const touches = r?.toca_pantalla ?? null;
  const sample = !!r?.muestra?.vistas?.length;
  if (touches === true && !sample) return { why: x.pending, how: null };
  if (!delivered && !p.evidence.length) return { why: x.notYet, how: null };
  if (sample) return { why: x.missing, how: null };
  // Nobody can tell whether it touches the screen: before delivery the photos may still come; after, only the fact.
  if (touches === null && !delivered) return { why: x.notYet, how: null };
  const cite = p.evidence.find((e) => e.cite.trim())?.cite.trim() ?? null;
  return { why: touches === false ? x.noScreen : x.noPhotos, how: cite ? x.verifiedWith(plain(cite)) : delivered ? x.verifiedTests : x.noEvidence };
}

/** A server's line on screen: no ticket keys, branches or the word for the test copy's box. */
const plain = (s: string) =>
  s
    .replace(/\bsandbox\b/gi, "copia de prueba")
    .replace(/\b[A-Z]{2,}-(?:I|IDEA)?\d+(?:-\d+)?\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

// ---- the owner's turn

/** PLA-303: the initiative's steps whose delivery goes in by itself (Decision.sola.entra) are not «te toca» on the rail
 *  or in the head: the board's stage still says so in the minutes before the sweep merges them. */
export function aloneSteps<T extends { built?: { steps: { key: string; etapa: string | null }[] } | null }>(d: T, decisions: Decision[]): T {
  const steps = d.built?.steps;
  if (!steps?.length) return d;
  const alone = (key: string) => decisions.some((x) => x.state === null && x.sola?.entra && (x.ref === key || (x.links ?? []).some((l) => l.kind === "ticket" && l.ref === key)));
  if (!steps.some((s) => s.etapa === "te_toca" && alone(s.key))) return d;
  return { ...d, built: { ...d.built!, steps: steps.map((s) => (s.etapa === "te_toca" && alone(s.key) ? { ...s, etapa: "en_revision" } : s)) } };
}

// PLA-303: sola, the delivery goes into the test copy by itself (Decision.sola.entra): no Aceptar, a line instead.
export type Turno = { d: Decision; state: "open" | "accepted" | "changes" | "sola" };
const about = (d: Decision, key: string) => d.ref === key || (d.links ?? []).some((l) => l.kind === "ticket" && l.ref === key);
/** The step's delivery and where it stands. Pass acts.decisions.withActed(decisions): an answer just given keeps the
 *  decision (with its state) until the next read, instead of the page losing it the moment it is accepted. */
export function turnoOf(key: string, decisions: Decision[]): Turno | null {
  const open = decisions.find((d) => d.state === null && about(d, key) && d.actions.some((a) => a === "fusionar" || a === "aceptar"));
  if (open) return { d: open, state: "open" };
  const alone = decisions.find((d) => d.state === null && about(d, key) && d.sola?.entra);
  if (alone) return { d: alone, state: "sola" };
  const done = decisions.filter((d) => d.state && about(d, key) && ["aceptar", "fusionar", "cambios"].includes(d.state.action)).sort((a, b) => (b.state!.at > a.state!.at ? 1 : -1))[0];
  if (!done) return null;
  return { d: done, state: done.state!.action === "cambios" ? "changes" : "accepted" };
}

// ---- old step links

/** The address parameter that opens the ficha at one of its pages (`parte=paso:<key>`). */
export const PARTE = "parte";
const PAGE_RE = /^(resumen|buzon|entendido|investigacion|diseno|plan|lista|construccion|publicado|historial|docs|paso:[A-Za-z0-9_-]+)$/;
/** The page an address asks the ficha to open at, or null. */
export function pageFromSearch(search: string): PageId | null {
  const v = new URLSearchParams(search).get(PARTE)?.trim() ?? "";
  return PAGE_RE.test(v) ? (v as PageId) : null;
}

/** The initiative a step belongs to, from the board (null: a loose ticket, or not on the board). */
export function pasoParent(k: string, tablero: { initiatives: { key: string; tickets: Pick<ProjectTicket, "key">[] }[] } | null | undefined): string | null {
  return tablero?.initiatives.find((i) => i.tickets.some((t) => t.key === k))?.key ?? null;
}

// ---- Docs

export type DocRow = { id: string; title: string; who: string; version: number | null; at: string | null; stop: string | null };
/** PLA-I106-2: a stage doc by its name on screen («Investigación», «Diseño»), whatever title it was stored with
 *  (Research, Design); any other doc keeps its own title. */
export function docName(title: string): string {
  return w().docNames[title.trim().toLowerCase()] ?? title;
}
/** Every doc of the initiative: the stops' (with their version), then any other the trail names, oldest first. */
export function docsOf(d: Pick<IdeaDetail, "stops" | "trail">): DocRow[] {
  const r = words(FICHA_RIEL_WORDS);
  const out: DocRow[] = [];
  const seen = new Set<string>();
  for (const s of d.stops) {
    if (!s.doc || seen.has(s.doc.id)) continue;
    seen.add(s.doc.id);
    // PLA-I106-2: the stop is named only when it says more than the doc's own name («Idea · Entendido», never
    // «Investigación · Investigación»).
    const title = docName(s.doc.title);
    out.push({ id: s.doc.id, title, who: whoOf(s.by), version: s.doc.version, at: s.at, stop: r.stops[s.stop] === title ? null : r.stops[s.stop] });
  }
  for (const t of d.trail ?? []) {
    if (t.kind !== "doc" || !t.doc || seen.has(t.doc.id)) continue;
    seen.add(t.doc.id);
    out.push({ id: t.doc.id, title: docName(t.doc.title), who: whoOf(t.who), version: null, at: t.at, stop: null });
  }
  return out;
}
const whoOf = (by: string | null) => (!by ? "" : by === "owner" ? words(FICHA_RIEL_WORDS).you : seatName(by));
