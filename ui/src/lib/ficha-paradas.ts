// PLA-I94-4 (PLA-IDEA44, canvas pass 2): the initiative ficha's stop pages, as data. Each page (Buzón, Entendido,
// Investigación, Diseño, Plan, Lista, Construcción, Publicado) reads the idea's docs and the initiative's data through
// one function here: what it shows and which tags and notes apply. PLA-I106-3: every text comes whole (no caps, no
// densities): the page grows and scrolls. Pure, tested without a browser (test/i94-paradas.test.ts,
// test/i106-3-paradas.test.ts).
import type { IdeaBuiltStep, IdeaDecision, IdeaDetail, IdeaStop, PedidoStop } from "./api.js";
import { TRAMOS, cronoView, duracion, type CronoBar } from "./cronometro.js";
import { seatName } from "./corriente.js";
import { stepBuilding, stepIcon, stepInWork, type RielIcon } from "./ficha-riel.js";
import { FICHA_RIEL_WORDS } from "./ficha-riel-words.js";
import { words } from "./i18n.js";
import { FICHA_PARADAS_WORDS } from "./ficha-paradas-words.js";

const w = () => words(FICHA_PARADAS_WORDS);
type Fmt = (iso: string) => string;
const ORDER: PedidoStop[] = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];

// Inline code (a backtick pair), written without a literal backtick so the words scanner reads this file right.
const CODE = new RegExp("\\x60([^\\x60]*)\\x60", "g");
/** Markdown written by an agent, as one plain line for a card (bold, code, links and headings go). */
export function plain(md: string | null | undefined): string {
  return (md ?? "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(CODE, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
/** A label inside a sentence: its first letter small, unless it reads as an acronym or a size («PR», «M»). */
const lower = (s: string) => (/^\p{Lu}(\p{Lu}|[^\p{L}]|$)/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? plain(v) : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : []);
export const stopOf = (d: Pick<IdeaDetail, "stops">, id: PedidoStop): IdeaStop | null => d.stops.find((s) => s.stop === id) ?? null;
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
/** A span worth saying: a minute or more (records written together are noise, as on the rail). */
const span = (a: string | null | undefined, b: string | null | undefined): string | null => {
  const x = ms(b) - ms(a);
  return Number.isFinite(x) && x >= 60_000 ? duracion(x) : null;
};
const who = (by: string) => (by === "product-owner" ? w().thePO : seatName(by));
const joinAnd = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} ${w().and} ${xs.at(-1)}`);

// ---- the eyebrow

/** The line over a stop's title: the stop, who delivered it, when, and how long it took since the stop before. */
export function stopEye(d: Pick<IdeaDetail, "stops">, id: PedidoStop, fmt: Fmt, extra?: string | null): string {
  const t = w();
  const s = stopOf(d, id);
  const name = words(FICHA_RIEL_WORDS).stops[id];
  if (!s) return name;
  const by = s.by ? (s.by === "owner" ? (id === "buzon" ? t.youAsked : t.delivered(t.you.toLowerCase())) : t.delivered(who(s.by))) : null;
  const i = ORDER.indexOf(id);
  const prev = [...d.stops].filter((x) => ORDER.indexOf(x.stop) < i && x.at).sort((a, b) => ms(b.at) - ms(a.at))[0];
  return [name, by, s.at ? fmt(s.at) : null, prev ? span(prev.at, s.at) : null, extra].filter(Boolean).join(" · ");
}

/** PLA-I117-2: the stop after `id` on the idea's route, skipping the stops the route leaves out. */
export function nextOnRoute(d: Pick<IdeaDetail, "stops">, id: PedidoStop): PedidoStop | null {
  return ORDER.slice(ORDER.indexOf(id) + 1).find((x) => !stopOf(d, x)?.skipped) ?? null;
}

// ---- PLA-I111-1: a stop the idea's route leaves out

export type SkipView = { eye: string; title: string; why: string | null; line: string };
/** The page of a skipped stop: who left it out and when, the reason as its title, and what that meant. Null when the
 *  stop is on the idea's route. */
export function skipView(d: Pick<IdeaDetail, "stops">, id: PedidoStop, fmt: Fmt): SkipView | null {
  const s = stopOf(d, id)?.skipped;
  if (!s) return null;
  const t = w();
  const name = words(FICHA_RIEL_WORDS).stops[id];
  const by = !s.by ? null : s.by === "owner" ? "owner" : s.by === "server" ? t.plania : who(s.by);
  const why = s.why ? plain(s.why).replace(/[.\s]+$/, "") : null;
  return { eye: t.skipEye(name, by, s.at ? fmt(s.at) : null), title: t.skipTitle(t.skipName[id] ?? name, why ? lower(why) : null), why, line: t.skipLine[id] ?? "" };
}

const ROUTE_STAGE: Partial<Record<PedidoStop, "research" | "design">> = { investigacion: "research", diseno: "design" };
/** PLA-I111-2: what the owner can do to this stop's place on the route: put a skipped stop back («pedir»: and whether
 *  the idea goes back to it or meets it ahead), or take off a stop the idea has not reached («quitar»). Null on a
 *  built idea, a closed one, a stop that is not optional, or a stop it already reached. */
export type RutaAction = { kind: "pedir" | "quitar"; stage: "research" | "design"; label: string; line: string };
export function rutaAction(d: Pick<IdeaDetail, "stops" | "status" | "promoted_to" | "kind">, id: PedidoStop): RutaAction | null {
  const stage = ROUTE_STAGE[id];
  if (!stage || d.kind === "initiative" || d.promoted_to || d.status !== "Open") return null;
  const s = stopOf(d, id);
  if (!s) return null;
  const t = w();
  if (s.skipped) return { kind: "pedir", stage, label: t.pedir[id]!, line: s.state === "done" ? t.pedirLine[id]! : t.pedirAhead[id]! };
  if (s.state === "todo" && !s.delivered) return { kind: "quitar", stage, label: t.noHaceFalta, line: t.noHaceFaltaLine[id]! };
  return null;
}

// ---- Buzón

export type BuzonView = { quote: string; owner: boolean; ini: string; chips: { text: string; tone: "calm" | "done" }[]; understood: string | null; after: string | null };
export function buzonView(d: Pick<IdeaDetail, "text" | "title" | "pedido" | "who" | "pictures" | "images" | "stops" | "understood" | "understood_text" | "ficha_po" | "ficha" | "built">, construyelo: string | null): BuzonView {
  const t = w();
  const b = stopOf(d, "buzon");
  const e = stopOf(d, "entendido");
  const owner = d.pedido;
  const n = d.pictures?.length || d.images || 0;
  const chips: BuzonView["chips"] = [{ text: owner ? t.fromPedir : t.proposedBy(seatName(d.who)), tone: "calm" }, { text: n ? t.images(n) : t.noImages, tone: "calm" }];
  const read = e?.delivered ? span(b?.at, e.at) : null;
  if (read) chips.push({ text: t.readIn(read), tone: "done" });
  const understood = str((d.understood_text ?? d.understood)?.replace(/^\s*entend[ií]\s*[:：-]\s*/i, "")) ?? str((d.ficha_po ?? d.ficha)?.problema);
  // What happened next: the stops it went through, how long that took, his yes and what it is now.
  const passed = d.stops.filter((s) => s.delivered && s.stop !== "buzon" && s.stop !== "lista").map((s) => words(FICHA_RIEL_WORDS).stops[s.stop]);
  const last = [...d.stops].filter((s) => s.delivered && s.stop !== "buzon" && s.at).sort((a, c) => ms(c.at) - ms(a.at))[0];
  const parts = [passed.length ? t.passed(span(b?.at, last?.at), joinAnd(passed)) : null, construyelo ? t.saidYes(construyelo) : null, d.built ? t.became(d.built.key, d.built.total) : null].filter(Boolean);
  const seat = seatName(d.who);
  return { quote: plain(d.text || d.title), owner, ini: owner ? t.you : seat === "PO" ? "PO" : seat.slice(0, 1).toUpperCase(), chips, understood, after: parts.length ? parts.join(" ") : null };
}

// ---- Entendido

export type Cell = { key: "problem" | "who" | "why"; label: string; text: string };
/** Problema, Para quién, Por qué ahora: from the idea stage's data, else the PO's ficha (only the problem is there). */
export function entendidoCells(d: Pick<IdeaDetail, "stops" | "ficha_po" | "ficha">): Cell[] {
  const t = w().cells;
  const data = stopOf(d, "entendido")?.data ?? null;
  const po = d.ficha_po ?? d.ficha;
  const cells: Cell[] = [
    { key: "problem", label: t.problem, text: str(data?.problem) ?? str(po?.problema) ?? "" },
    { key: "who", label: t.who, text: str(data?.who) ?? "" },
    { key: "why", label: t.why, text: str(data?.why_now) ?? "" },
  ];
  return cells.filter((c) => c.text);
}
/**
 * PLA-I106-3: one of his decisions as the page reads it (these pages belong to a built initiative, so the decisions are
 * read only; an open idea changes them on its own ficha, decisiones.tsx). The answer in force in full, who chose it
 * (the PO's recommendation standing as it was assumed, or his own pick: he decided, or the option in force is not the
 * recommended one), the PO's why and the options left out. more is the disclosure's label, null when there is neither
 * a why nor another option.
 */
export type DecisionView = { n: number; question: string; answer: string; by: "po" | "you"; tag: string; why: string | null; others: { text: string; rec: boolean }[]; more: string | null };
export function decisionView(q: IdeaDecision): DecisionView {
  const t = w();
  const options = q.options.map((o) => plain(o));
  const at = options[q.chosen - 1] !== undefined ? q.chosen : q.recommended;
  const by = q.state === "decided" || q.chosen !== q.recommended ? "you" : "po";
  const why = str(q.why);
  const others = options.map((text, i) => ({ text, rec: i + 1 === q.recommended })).filter((o, i) => i + 1 !== at && o.text);
  return { n: q.n, question: plain(q.question), answer: options[at - 1] ?? "", by, tag: by === "you" ? t.chosenByYou : t.chosenByPO, why, others, more: why || others.length ? t.moreOf(!!why, others.length) : null };
}

// ---- Investigación

/** The option Research recommends, only when it is named (its data, or «opción N» in its words). */
export function recommendedOption(d: Pick<IdeaDetail, "research">): number | null {
  const r = d.research;
  if (r.recommended && r.options.some((o) => o.n === r.recommended)) return r.recommended;
  const n = Number(/opci[oó]n\s*(\d+)/i.exec(r.recommendation ?? "")?.[1] ?? NaN);
  return r.options.some((o) => o.n === n) ? n : null;
}
/** The option the work followed, when it is known: the one he picked on Investigación, the recommended one he said
 *  yes to, or the one Diseño's chosen approach names. Unknown is null: no «Se hizo» tag then. */
export function followedOption(d: Pick<IdeaDetail, "research" | "stops">): number | null {
  const has = (n: number | null | undefined): n is number => !!n && d.research.options.some((o) => o.n === n);
  const a = stopOf(d, "investigacion")?.answer;
  if (a?.verdict === "opcion" && has(a.option)) return a.option;
  if (a?.verdict === "ok") return recommendedOption(d);
  const approach = str(stopOf(d, "diseno")?.data?.approach);
  const n = Number(/opci[oó]n\s*(\d+)/i.exec(approach ?? "")?.[1] ?? NaN);
  return has(n) ? n : null;
}
export type OptionTag = { tone: "you" | "live"; label: string };
export type OptionView = { n: number; title: string; text: string; tags: OptionTag[]; tone: "you" | "live" | null };
export type ResearchView = { title: string; options: OptionView[]; learned: string[]; unknown: string[]; empty: boolean };
export function researchView(d: Pick<IdeaDetail, "research" | "stops">): ResearchView {
  const t = w();
  const rec = recommendedOption(d);
  const done = followedOption(d);
  const options = d.research.options.map((o) => {
    const tags: OptionTag[] = [];
    if (o.n === done) tags.push({ tone: "you", label: t.tagDone });
    if (o.n === rec) tags.push({ tone: "live", label: t.tagRecommended });
    return { n: o.n, title: plain(o.title), text: plain(o.text), tags, tone: tags[0]?.tone ?? null };
  });
  const learnedAll = strs(d.research.learned ?? []);
  const unknownAll = strs(d.research.unknown);
  const recTitle = options.find((o) => o.n === rec)?.title ?? null;
  return {
    title: options.length ? t.researchTitle(options.length, recTitle ? lower(recTitle) : null) : t.researchNoOptions,
    options,
    // PLA-I106-3: every lesson and every unknown, whole.
    learned: learnedAll,
    unknown: unknownAll,
    empty: !options.length && !learnedAll.length && !unknownAll.length,
  };
}

// ---- Diseño

// PLA-I106-3: the card's caption already says «El diseño elegido»; an approach that opens with those words (or
// «Elegida:») does not say them twice.
const CHOSEN_PREFIX = /^\s*(?:(?:el\s+)?dise[ñn]o\s+elegido|elegid[ao]|chosen(?:\s+design)?)\s*[:：·-]\s*/i;
/** The approach Artist chose, one paragraph: its data, else the doc's first paragraph that is not a heading. */
export function approachOf(d: Pick<IdeaDetail, "stops">): string | null {
  const s = stopOf(d, "diseno");
  const data = str(s?.data?.approach);
  if (data) return data.replace(CHOSEN_PREFIX, "") || data;
  const para = (s?.doc?.markdown ?? "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^#/.test(p) && !/^[-*|]/.test(p));
  return para ? plain(para).replace(CHOSEN_PREFIX, "") || plain(para) : null;
}
/** PLA-I106-3: «Qué entra» and «Qué no entra», from the design stage's data (scope, out_of_scope). A design written by
 *  hand has neither: both lists empty. */
export function designScope(d: Pick<IdeaDetail, "stops">): { scope: string[]; out: string[] } {
  const data = stopOf(d, "diseno")?.data ?? null;
  return { scope: strs(data?.scope), out: strs(data?.out_of_scope) };
}
// PLA-I119-3: the frames are the Diseño review now (lib/diseno.ts); the tile grid and its layout are gone.
export type Changed = { kind: "answer"; text: string | null } | { kind: "decision"; question: string; option: string };
const CHANGES = ["cambios", "corregir", "opcion"];
/** «Cambió en el camino»: the plan carries something the frames do not show. That is so when, after Diseño was
 *  delivered and before the plan was, he asked Diseño for changes (or picked another option), or decided one of the
 *  PO's questions: the plan was written with it, the frames before it. Nothing changed (or no plan yet): null. */
export function changedOnTheWay(d: Pick<IdeaDetail, "stops" | "decisions">): Changed | null {
  const dis = stopOf(d, "diseno");
  const plan = stopOf(d, "plan");
  if (!dis?.delivered || !dis.at || !plan?.delivered || !plan.at) return null;
  const from = ms(dis.at);
  const to = ms(plan.at);
  const a = dis.answer;
  if (a && CHANGES.includes(a.verdict) && ms(a.at) >= from && ms(a.at) <= to) return { kind: "answer", text: str(a.text) };
  const q = [...(d.decisions ?? [])]
    .filter((x) => x.state === "decided" && x.at && ms(x.at) > from && ms(x.at) <= to)
    .sort((x, y) => ms(y.at) - ms(x.at))[0];
  return q ? { kind: "decision", question: plain(q.question), option: plain(q.options[q.chosen - 1] ?? "") } : null;
}
export function changedLine(c: Changed): string {
  const t = w();
  if (c.kind === "decision") return t.changedDecision(c.question, c.option);
  return c.text ? t.changedAnswer(c.text) : t.changedAnswerBare;
}

// ---- Plan

/** A step's chip, the rail's state word without its PR. */
export function chipOf(s: Pick<IdeaBuiltStep, "etapa" | "status"> & Pick<Partial<IdeaBuiltStep>, "accepted">): { tone: RielIcon; text: string } {
  const x = w().step;
  const icon = stepIcon(s);
  if (s.accepted && icon === "ok") return { tone: "ok", text: x.ok };
  switch (s.etapa) {
    case "te_toca":
      return { tone: "you", text: x.you };
    case "publicado":
      return { tone: "ok", text: x.published };
    case "en_qa":
    case "en_revision":
      return { tone: "live", text: x.qa };
    case "devuelto":
      return { tone: "live", text: x.back };
    case "bloqueado":
    case "pospuesto":
    case "en_espera":
    case "sin_dueno":
      return { tone: "todo", text: x.stopped };
    default:
      return { tone: icon, text: icon === "ok" ? x.ok : icon === "live" ? x.live : icon === "you" ? x.you : x.todo };
  }
}
// Where a project keeps its database migrations: drizzle/migrations, prisma/migrations, db/migrate, supabase/migrations…
const MIGRATION = /(^|\/)(migrations?|migrate)\//i;
export type Migration = { kind: "yes"; steps: number[] } | { kind: "no" } | { kind: "unknown" };
/** Whether the plan migrates: a step's files under a migrations folder. A plan that lists no files cannot say. */
export function migrationOf(d: Pick<IdeaDetail, "plan">): Migration {
  const steps = d.plan?.steps ?? [];
  if (!steps.some((s) => s.files?.length)) return { kind: "unknown" };
  const at = steps.flatMap((s, i) => ((s.files ?? []).some((f) => MIGRATION.test(f)) ? [i + 1] : []));
  return at.length ? { kind: "yes", steps: at } : { kind: "no" };
}
/** PLA-I106-3: a plan step in full: its title, «Listo cuando», «Para probarlo», its state and the built step it became
 *  (key: the page its link opens; null while the plan has no step on the board for it). */
export type PlanStepView = { n: number; title: string; done: string | null; try: string | null; chip: { tone: RielIcon; text: string } | null; key: string | null; cambio?: PlanCambioView | null };
/** PLA-I111-3: a plan step's kind of change as the plan shows it: «se ve», «se comporta» or «no se ve», what that means
 *  for him, and how to check a step that has no screen. null: the plan does not say (an older plan, an ops step). */
export type PlanCambioView = { kind: "se_ve" | "se_comporta" | "no_se_ve"; label: string; tip: string; prueba: string | null };
export function planCambioOf(s: { cambio?: string | null; se_ve?: boolean | null; prueba?: string | null }): PlanCambioView | null {
  const kind = s.cambio === "se_ve" || s.cambio === "se_comporta" || s.cambio === "no_se_ve" ? s.cambio : s.se_ve === true ? "se_ve" : s.se_ve === false ? "no_se_ve" : null;
  if (!kind) return null;
  const t = w();
  return { kind, label: t.cambio[kind]!, tip: t.cambioTip[kind]!, prueba: kind === "se_comporta" ? (str(s.prueba) ?? null) : null };
}
export type PlanView = {
  title: string;
  steps: PlanStepView[];
  risks: string[];
  size: string;
  migration: string;
  migrates: boolean;
};
export function planView(d: Pick<IdeaDetail, "plan" | "plan_steps" | "ficha" | "built">): PlanView {
  const t = w();
  const built = d.built?.steps ?? [];
  const raw = d.plan?.steps.length
    ? d.plan.steps.map((s) => ({ title: plain(s.title), done: str(s.done_when), try: str(s.try_it), cambio: planCambioOf(s) }))
    : d.plan_steps.map((x) => ({ title: plain(x), done: null, try: null, cambio: null }));
  const steps = raw.map((s, i) => ({ n: i + 1, ...s, chip: built[i] ? chipOf(built[i]!) : null, key: built[i]?.key ?? null }));
  const size = str(d.plan?.size ?? d.ficha?.tamano)?.replace(/[.\s]+$/, "") ?? null;
  const allRisks = d.plan?.risks?.length ? strs(d.plan.risks) : strs((d.ficha?.riesgos ?? "").split(/\n+/));
  const m = migrationOf(d);
  return {
    // PLA-I106-3: the size is said once, in the side card.
    title: steps.length ? t.planTitle(steps.length) : t.planNoSteps,
    steps,
    risks: allRisks,
    size: t.sizeSteps(size, steps.length),
    migration: m.kind === "yes" ? t.migrates(m.steps) : m.kind === "no" ? t.noMigration : t.migrationUnknown,
    migrates: m.kind === "yes",
  };
}

// ---- Lista

export type ListaView = { title: string; yes: string; line: string | null; took: string | null; steps: { cap: string; rows: string[] }; decisions: { cap: string; rows: { question: string; answer: string }[] } };
/** His yes: when he said «Constrúyelo», what it became and how long the idea took to get there; then (PLA-I106-3) what
 *  he said yes to: the steps by name and his decisions with their answers, not two bare counts. */
export function listaView(d: Pick<IdeaDetail, "built" | "decisions" | "plan_steps" | "plan">, r: { construyelo: string | null; caminoTime: string | null }): ListaView {
  const t = w();
  const titles = d.built?.steps.length ? d.built.steps.map((s) => plain(s.title)) : d.plan?.steps.length ? d.plan.steps.map((s) => plain(s.title)) : d.plan_steps.map((x) => plain(x));
  const n = d.built?.total ?? titles.length;
  const decided = (d.decisions ?? []).map(decisionView).filter((x) => x.answer);
  return {
    title: t.listaTitle,
    yes: r.construyelo ? t.yesAt(r.construyelo) : t.yesNoTime,
    line: d.built ? t.onBoard(d.built.key, n) : null,
    took: r.caminoTime ? t.tookToYes(r.caminoTime) : null,
    steps: { cap: t.stepsN(titles.length), rows: titles },
    decisions: { cap: t.decisionsN(decided.length), rows: decided.map((x) => ({ question: x.question, answer: x.answer })) },
  };
}

// ---- Construcción

/** PLA-I106-3: started is false for a step nobody has worked on: its card says «Sin empezar» and draws no time. */
export type ObraCard = { n: number; key: string; title: string; icon: RielIcon; chip: { tone: RielIcon; text: string }; done: string | null; bars: CronoBar[]; started: boolean; time: string; pr: string; building: boolean };
export type ObraView = { eye: string; title: string; chip: { tone: RielIcon; text: string } | null; cards: ObraCard[]; total: CronoBar[]; legend: string };
export function obraView(d: Pick<IdeaDetail, "built" | "plan">): ObraView {
  const t = w();
  const b = d.built;
  const steps = b?.steps ?? [];
  const c = cronoView(b?.tiempo);
  const plan = d.plan?.steps ?? [];
  const cards: ObraCard[] = steps.map((s, i) => {
    const cs = c?.steps.find((x) => x.key === s.key);
    // A step still to do whose only time is time nobody worked («nadie») has not started.
    const started = !!cs && cs.bars.length > 0 && (stepIcon(s) !== "todo" || cs.bars.some((x) => x.tramo !== "detenido"));
    return {
      n: i + 1,
      key: s.key,
      title: plain(s.title),
      icon: stepIcon(s),
      building: stepBuilding(s),
      chip: chipOf(s),
      done: str(plan[i]?.done_when),
      bars: cs?.bars ?? [],
      started,
      time: started && cs ? cs.text : t.noTime,
      pr: s.pr ? t.pr(s.pr.number, s.pr.state) : t.noPr,
    };
  });
  const you = cards.find((x) => x.icon === "you");
  const live = stepInWork(cards);
  const ok = cards.filter((x) => x.icon === "ok").length;
  const title = you ? t.obraYou(you.n) : live ? t.obraLive(live.n) : cards.length && ok === cards.length ? t.obraAll : ok ? t.obraWaits(ok, cards.length) : t.obraStart;
  const totals = b?.tiempo?.totals;
  const legend = totals ? TRAMOS.filter((x) => (totals[x] ?? 0) > 0).map((x) => `${t.tramo[x]} ${duracion(totals[x])}`).join(" · ") : "";
  const name = words(FICHA_RIEL_WORDS).construccion;
  return {
    eye: [name, t.obraEye(b?.done ?? ok, b?.total ?? cards.length), c?.headline ?? null].filter(Boolean).join(" · "),
    title,
    chip: you ? { tone: "you", text: t.step.you } : null,
    cards,
    total: c?.total ?? [],
    legend,
  };
}

// ---- Publicado

export type PubRow = { n: number; key: string; title: string; icon: RielIcon; text: string };
export type PubView = { state: "done" | "failed" | "building" | "checking" | "waiting"; title: string; line: string; icon: RielIcon; rows: PubRow[]; count: string; due: { text: string; late: boolean } | null };
const PUBLISHED = ["Released"];
/** What is left to publish: every step with its state toward production, the deploy and when it went out; the due
 *  date when the initiative has one (late once past and not published). today is the server's day, YYYY-MM-DD. */
export function pubView(d: Pick<IdeaDetail, "built">, fmt: Fmt, fmtDay: (ymd: string) => string, today: string): PubView {
  const t = w();
  const b = d.built;
  const steps = b?.steps ?? [];
  const dep = b?.deploy?.state ?? null;
  const rows: PubRow[] = steps.map((s, i) => {
    const base = { n: i + 1, key: s.key, title: plain(s.title) };
    if (b?.published_at || s.etapa === "publicado" || PUBLISHED.includes(s.status)) return { ...base, icon: "ok", text: t.row.published };
    if (stepIcon(s) === "ok") {
      if (dep === "error") return { ...base, icon: "you", text: t.row.failed };
      if (dep === "building" || dep === "checking") return { ...base, icon: "live", text: t.row.deploying };
      return { ...base, icon: "todo", text: t.row.waitDeploy };
    }
    const c = chipOf(s);
    return { ...base, icon: c.tone, text: c.text };
  });
  const left = rows.filter((r) => r.text !== t.row.published).length;
  const state: PubView["state"] = b?.published_at ? "done" : dep === "error" ? "failed" : dep === "building" ? "building" : dep === "checking" ? "checking" : "waiting";
  const title = state === "done" ? t.pubTitleDone : state === "failed" ? t.pubTitleFailed : state === "building" ? t.pubTitleBuilding : left ? t.pubTitleLeft(left) : t.pubTitleBuilding;
  const line = state === "done" ? `${t.pubAt(fmt(b!.published_at!))}. ${t.pubDoneLine(rows.length)}` : state === "failed" ? t.pubFailedLine : state === "building" ? t.pubBuildingLine : state === "checking" ? t.pubCheckingLine : t.pubWaitLine;
  const icon: RielIcon = state === "done" ? "ok" : state === "failed" ? "you" : state === "waiting" ? "todo" : "live";
  const dueOn = b?.due_on ?? null;
  const late = !!dueOn && state !== "done" && dueOn < today;
  return {
    state,
    title,
    line,
    icon,
    rows,
    count: t.publishedN(rows.length - left, rows.length),
    due: dueOn ? { text: late ? t.overdue(fmtDay(dueOn)) : t.due(fmtDay(dueOn)), late } : null,
  };
}
