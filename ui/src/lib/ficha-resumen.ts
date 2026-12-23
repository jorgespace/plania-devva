// PLA-I94-2 (PLA-IDEA44, canvas pass 2): the initiative ficha's Resumen page as data. The Te toca card (what waits on
// the owner, or who has the work), Avance (a ring with one segment per step, its legend and an estimate of when it is
// published), the steps with their chip, and the owner's decisions. Pure, tested without a browser (test/i94-resumen.test.ts).
import type { Decision, IdeaBuilt, IdeaDetail } from "./api.js";
import { stepIcon, stepInWork, type RielIcon, type RielStep } from "./ficha-riel.js";
import { duracion } from "./cronometro.js";
import { words } from "./i18n.js";
import { FICHA_RESUMEN_WORDS } from "./ficha-resumen-words.js";
import { stepWaitLine, waitLine } from "./aqui.js";

const w = () => words(FICHA_RESUMEN_WORDS);
export type StepTone = "ok" | "you" | "live" | "todo";
/** A step's icon is one of four tones here (the idea's «done», «redo» (PLA-351) and «skip» (PLA-I111-1) never reach a step). */
export const toneOf = (icon: RielIcon): StepTone => (icon === "done" ? "ok" : icon === "redo" || icon === "skip" ? "todo" : icon);

// ---- Avance: the ring

const R = 36;
export const RING_C = 2 * Math.PI * R;
export type RingSeg = { tone: StepTone; dash: string; offset: string };
/** One arc per step, in order from the top, with a small gap between arcs (thinner when there are many steps). */
export function ringOf(steps: Pick<RielStep, "icon">[]): RingSeg[] {
  const n = steps.length;
  if (!n) return [];
  const seg = RING_C / n;
  const gap = n === 1 ? 0 : Math.min(4, seg * 0.18);
  return steps.map((s, i) => ({ tone: toneOf(s.icon), dash: `${(seg - gap).toFixed(2)} ${(RING_C - seg + gap).toFixed(2)}`, offset: (-(i * seg) - gap / 2).toFixed(2) }));
}

export type LegendRow = { tone: StepTone; label: string; n: number };
/** The legend under the ring: the tones present, accepted first. */
export function legendOf(steps: Pick<RielStep, "icon">[]): LegendRow[] {
  const order: StepTone[] = ["ok", "you", "live", "todo"];
  const count = (t: StepTone) => steps.filter((s) => toneOf(s.icon) === t).length;
  return order.map((t) => ({ tone: t, label: w().legend[t], n: count(t) })).filter((r) => r.n > 0);
}

/** «Pedido hace 2 h 16»: from the owner's first word (the idea's Buzón, or the first trail row). */
export function askedAgo(d: Pick<IdeaDetail, "stops" | "trail">, now: number): string | null {
  const first = d.stops.find((s) => s.stop === "buzon")?.at ?? [...(d.trail ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]?.at ?? null;
  if (!first) return null;
  const ms = now - Date.parse(first);
  return ms >= 60_000 ? w().askedAgo(duracion(ms)) : null;
}

// ---- Te toca

/** A time as the ficha writes it, without «hoy»: «04:32» today, «7 dic 04:32» another day. */
export const bare = (at: string) => at.replace(/^(hoy|today)\s+/i, "");
const isClock = (at: string) => /^\d{1,2}:\d\d$/.test(at);

/** The delivery decision for a step that waits on the owner (the same rule as lib/etapas.ts deliveryFor). */
export function deliveryOf(key: string, decisions: Decision[]): Decision | null {
  return decisions.find((d) => d.state === null && d.actions.some((a) => a === "fusionar" || a === "aceptar") && (d.ref === key || (d.links ?? []).some((l) => l.kind === "ticket" && l.ref === key))) ?? null;
}
export const acceptAction = (d: Decision): "fusionar" | "aceptar" | null => d.actions.find((a): a is "fusionar" | "aceptar" => a === "fusionar" || a === "aceptar") ?? null;

export type TocaKind = "you" | "live" | "qa" | "publishing" | "next" | "all" | "published" | "failed" | "close" | "empty";
/** PLA-I118-2: the colour of the card's eyebrow (the card itself is never tinted): his turn, someone working, a failure. */
export type TocaTone = "you" | "live" | "bad" | "calm";
export const tocaTone = (x: Pick<Toca, "kind" | "waits">): TocaTone => (x.kind === "failed" ? "bad" : x.waits ? "you" : x.kind === "live" || x.kind === "qa" || x.kind === "publishing" ? "live" : "calm");
export type Toca = {
  kind: TocaKind;
  /** The step it is about (the one that waits, is built, or comes next). */
  step: RielStep | null;
  eye: string;
  title: string;
  body: string;
  /** Amber when it waits on the owner. */
  waits: boolean;
};

/**
 * What the card says. justAccepted: the step the owner accepted on this page (the body says so). eta: the timeline's estimate
 * (lib/ficha-tiempo.ts timelineOf), as a time already written. publishedAt: b.published_at, written.
 */
export function tocaOf(
  r: { steps: RielStep[] },
  b: Pick<IdeaBuilt, "published_at" | "can_close" | "deploy"> & { steps?: IdeaBuilt["steps"] },
  // review (PLA-I108 browser pass): the owner's one card for the whole initiative is open on this page.
  o: { dl?: Decision | null; asked?: Decision | null; since?: string | null; eta?: string | null; publishedAt?: string | null; justAccepted?: { n: number; pr: boolean } | null; live?: string; review?: boolean } = {},
): Toca {
  const t = w();
  const you = r.steps.find((s) => s.icon === "you") ?? null;
  const live = stepInWork(r.steps);
  const next = r.steps.find((s) => s.icon === "todo") ?? null;
  const said = o.justAccepted ? `${o.justAccepted.pr ? t.acceptedMerge(o.justAccepted.n) : t.accepted(o.justAccepted.n)} ` : "";
  const eta = o.eta ? t.etaBody(bare(o.eta), isClock(bare(o.eta))) : "";
  const pub = bare(o.publishedAt ?? "");
  if (b.deploy?.state === "error") return { kind: "failed", step: null, eye: t.eyeFailed, title: t.failedTitle, body: t.failedBody, waits: true };
  // PLA-296: the step waits on a question, not a delivery: the card names the question; it is answered on this page.
  // PLA-I106-3: the question is written whole (no «…» after 90 characters): its full text is the call's body, its
  // title a shortened copy (pendiente.tsx reads it the same way).
  if (you && !o.dl && o.asked)
    return { kind: "you", step: you, eye: o.since ? `${t.eyeYou} · ${t.since(bare(o.since))}` : t.eyeYou, title: stepWaitLine(you.n, you.full, o.asked, false), body: waitLine(o.asked.kind === "question" && o.asked.body?.trim() ? { ...o.asked, title: o.asked.body.trim() } : o.asked, undefined, true), waits: true };
  if (you)
    return {
      kind: "you",
      step: you,
      eye: o.since ? `${t.eyeYou} · ${t.since(bare(o.since))}` : t.eyeYou,
      title: t.acceptTitle(you.n, you.full),
      body: o.dl?.body?.trim() || o.dl?.detail?.trim() || t.acceptBody(you.pr),
      waits: true,
    };
  if (b.can_close) return { kind: "close", step: null, eye: t.eyeClose, title: t.closeTitle, body: t.closeBody, waits: true };
  // PLA-I108 (browser pass): every step is accepted and the initiative's one review waits on him. The card said «Nada
  // te espera · Falta publicarlos» right under the card that asks him.
  if (o.review && !b.published_at) return { kind: "all", step: null, eye: t.eyeYou, title: t.reviewTitle, body: t.reviewBody, waits: true };
  if (b.published_at) return { kind: "published", step: null, eye: t.eyeNone, title: t.publishedTitle(pub, isClock(pub)), body: t.publishedBody, waits: false };
  // PLA-I118-2: what the client already knows and the card did not say: a publish on its way, a step Plania checks.
  if (b.deploy?.state === "building" || b.deploy?.state === "checking") return { kind: "publishing", step: null, eye: t.eyePublishing, title: t.publishingTitle, body: t.publishingBody, waits: false };
  const qaKey = b.steps?.find((s) => s.etapa === "en_qa")?.key;
  const qa = qaKey ? (r.steps.find((s) => s.key === qaKey) ?? null) : null;
  if (qa) return { kind: "qa", step: qa, eye: t.eyeQa, title: t.qaTitle(qa.n, qa.full), body: `${said}${t.qaBody}${eta}`.trim(), waits: false };
  if (live) return { kind: "live", step: live, eye: t.eyeLive(o.live ?? "Taller"), title: t.liveTitle(o.live ?? "Taller", live.n, live.full), body: `${said}${t.liveBody(live.n)}${eta}`, waits: false };
  if (next) return { kind: "next", step: next, eye: t.eyeNone, title: t.nextTitle(next.n, next.full), body: `${said}${t.nextBody}${eta}`.trim(), waits: false };
  if (r.steps.length) return { kind: "all", step: null, eye: t.eyeNone, title: t.allTitle, body: `${said}${t.allBody}`, waits: false };
  return { kind: "empty", step: null, eye: t.eyeNone, title: t.noStepsTitle, body: t.noStepsBody, waits: false };
}

/** The green chips on the card: tests passed, and Plania's review found nothing (lib/evidencia.ts evidenceView). */
export function chipsOf(ev: { tests: { ok: boolean | null }; review: { ok: boolean | null } } | null): string[] {
  if (!ev) return [];
  const out: string[] = [];
  if (ev.tests.ok === true) out.push(w().testsGreen);
  if (ev.review.ok === true) out.push(w().verified);
  return out;
}

/** The step's photos (El Probador's «después» at desktop width), the first two for the strip, and how many in all. */
// PLA-I109-3: the step's photos of the change at desktop width (the builder's own, framed on the part that changed).
export function photosOf<F extends { viewport: string; label: string }>(read: { mira?: readonly F[] | null } | null | undefined): { all: number; strip: (F & { i: number })[] } {
  const all = (read?.mira ?? []).filter((f) => f.viewport === "desktop").map((f, i) => ({ ...f, i }));
  return { all: all.length, strip: all.slice(0, 2) };
}

/**
 * The read as it is right after the owner accepts a step: that step accepted (merged), so the card, the ring and the
 * rail move before the server answers. Any IdeaDetail without that step comes back as it was.
 */
export function acceptedRead<T extends Pick<IdeaDetail, "built">>(d: T, key: string): T {
  const b = d.built;
  if (!b || !b.steps.some((s) => s.key === key && s.etapa !== "integrado")) return d;
  return { ...d, built: { ...b, steps: b.steps.map((s) => (s.key === key ? { ...s, etapa: "integrado" as const, status: "Merged" } : s)) } };
}

/**
 * Whether «Aceptaste el paso N» still holds: false once the decision came back as something else than an accept (a
 * clash sends the step back to Taller as «cambios») or a read that is not ours still has the step not accepted.
 * inFlight: the call has not answered yet (the read is our optimistic one then).
 */
export function acceptHolds(o: { decision: Pick<Decision, "state"> | null | undefined; step: { etapa: IdeaBuilt["steps"][number]["etapa"]; status: string } | null | undefined; inFlight: boolean }): boolean {
  if (o.inFlight) return true;
  const action = o.decision?.state?.action;
  if (action && action !== "aceptar" && action !== "fusionar") return false;
  return !!o.step && toneOf(stepIcon(o.step)) === "ok";
}

// ---- the three panels

export const chipOf = (icon: RielIcon): { tone: StepTone; label: string } => ({ tone: toneOf(icon), label: w().chip[toneOf(icon)] });

export type DecisionLine = { a: string; b: string };
/** The owner's decisions: what is in force, in bold, and the question it answered. */
export function decisionsOf(d: Pick<IdeaDetail, "decisions">): DecisionLine[] {
  return (d.decisions ?? []).map((x) => ({ a: x.options[x.chosen - 1] ?? x.options[0] ?? "", b: x.question })).filter((x) => x.a);
}

