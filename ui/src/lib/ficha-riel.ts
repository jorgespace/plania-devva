// PLA-I94-1 (PLA-IDEA44, canvas pass 2): the initiative ficha's rail, as data. The stops from the idea to the plan,
// «Dijiste Constrúyelo», the steps being built and Publicado, each with the icon of its state (done, accepted, waits
// for you, being built, to do), its time and who; the order of the pages for the previous/next arrows; and the
// sentence in the ficha's head. Pure, tested without a browser (test/i94-ficha-riel.test.ts).
import type { EtapaId, IdeaBuiltStep, IdeaDetail, PedidoStop } from "./api.js";
import { duracion } from "./cronometro.js";
import { seatName } from "./corriente.js";
import { words } from "./i18n.js";
import { FICHA_RIEL_WORDS } from "./ficha-riel-words.js";
import { historyOf } from "./ficha-historial.js";

const w = () => words(FICHA_RIEL_WORDS);

export const RIEL_STOPS: PedidoStop[] = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"];
/** done: a stop of the idea delivered; ok: a step accepted; you: waits for the owner; live: someone works it; redo: a
 *  stop of the idea delivered before he sent an earlier one back, so it is redone (PLA-351); skip: a stop the idea's
 *  route leaves out (PLA-I111-1), drawn struck through with «no hizo falta». */
export type RielIcon = "done" | "ok" | "you" | "live" | "redo" | "skip" | "todo";
/** How the line under an icon goes down to the next one: solid for what is behind, dashed for what is ahead. */
export type RielLine = "solid" | "dash" | "none";
/** A page of the ficha: resumen, a stop of the idea, construccion, paso:<key>, publicado, historial, docs. */
export type PageId = "resumen" | PedidoStop | "construccion" | `paso:${string}` | "publicado" | "historial" | "docs";

export type RielItem = { id: PageId; name: string; meta: string | null; icon: RielIcon; line: RielLine; time: string | null; tip: string; tone: RielIcon };
/** building: someone builds it right now (PLA-341), so a step that only waits on its review is not named as in work. */
export type RielStep = RielItem & { key: string; n: number; full: string; pr: number | null; building: boolean };
export type Riel = {
  /** PLA-I102-1: not an initiative yet (a request or an idea): Construcción and Publicado are only ahead. */
  idea: boolean;
  toca: number;
  /** The idea's stops, or none when the initiative never was an idea (PLA-63). */
  camino: RielItem[];
  caminoTime: string | null;
  construyelo: string | null;
  steps: RielStep[];
  done: number;
  total: number;
  publicado: RielItem;
  historial: number;
  docs: number;
  /** PLA-I102-3: the idea's sources (null on an initiative: no «Fuentes» in its foot). */
  fuentes: number | null;
  order: PageId[];
};

const isPaso = (id: string): id is `paso:${string}` => id.startsWith("paso:");
export const pasoKey = (id: PageId): string | null => (isPaso(id) ? id.slice(5) : null);

/** PLA-325: the name of the open page, for the folded rail's button on a phone. Steps read «n · name», as on the rail. */
export function pageLabel(riel: Riel, page: PageId, names: { resumen: string; construccion: string; historial: string; docs: string }): string {
  if (page === "resumen" || page === "construccion" || page === "historial" || page === "docs") return names[page];
  const step = riel.steps.find((s) => s.id === page);
  if (step) return `${step.n} · ${step.name}`;
  if (page === riel.publicado.id) return riel.publicado.name;
  return riel.camino.find((c) => c.id === page)?.name ?? names.resumen;
}

const OK: EtapaId[] = ["integrado", "publicado", "hecho"];
const LIVE: EtapaId[] = ["construyendo", "devuelto", "en_qa", "en_revision"];
const DONE_STATUS = ["Done", "Merged", "Released"];
const LIVE_STATUS = ["In progress", "In review"];

type StepState = Pick<IdeaBuiltStep, "etapa" | "status"> & Pick<Partial<IdeaBuiltStep>, "accepted">;

/** PLA-341: whether someone builds the step right now (being built or sent back), not waiting on a review. */
export const stepBuilding = (s: StepState): boolean => (s.etapa ? s.etapa === "construyendo" || s.etapa === "devuelto" : s.status === "In progress");

/** The step in work among steps drawn as live: the one being built first, else the first one in review. */
export const stepInWork = <T extends { icon: RielIcon; building: boolean }>(steps: T[]): T | null =>
  steps.find((s) => s.icon === "live" && s.building) ?? steps.find((s) => s.icon === "live") ?? null;

/** The icon of a step, from its stage (and its status when an older server sends no stage). */
export function stepIcon(s: StepState): RielIcon {
  if (s.etapa === "te_toca") return "you";
  // PLA-341: accepted on an initiative built on one branch. It stays In review until the initiative lands. PLA-343:
  // also while QA runs its tests (en_qa); a step sent back to its builder is no longer accepted.
  if (s.accepted && s.etapa !== "devuelto" && s.etapa !== "construyendo") return "ok";
  if (s.etapa ? OK.includes(s.etapa) : DONE_STATUS.includes(s.status)) return "ok";
  if (s.etapa ? LIVE.includes(s.etapa) : LIVE_STATUS.includes(s.status)) return "live";
  return "todo";
}

/** The line under a step's name. */
export function stepMeta(s: StepState & Pick<IdeaBuiltStep, "pr">): string {
  const x = w().step;
  const pr = s.pr ? ` · ${w().pr(s.pr.number)}` : "";
  if (s.accepted && stepIcon(s) === "ok") return x.ok;
  switch (s.etapa) {
    case "te_toca":
      return `${x.you}${pr}`;
    case "publicado":
      return x.published;
    case "integrado":
    case "hecho":
      return x.ok;
    case "en_qa":
    case "en_revision":
      return x.qa;
    case "devuelto":
      return x.back;
    case "construyendo":
      return x.live;
    case "bloqueado":
    case "pospuesto":
    case "en_espera":
    case "sin_dueno":
      return x.stopped;
    default:
      return stepIcon(s) === "ok" ? x.ok : stepIcon(s) === "live" ? x.live : x.todo;
  }
}

/** A short name for a step: its title without the initiative's own words in front, kept whole (CSS cuts it). */
export const stepName = (title: string) => title.replace(/\s+/g, " ").trim();

const who = (by: string | null) => (!by ? "" : by === "owner" ? w().you : seatName(by));

type Fmt = (iso: string) => string;

type Stop = IdeaDetail["stops"][number];
const CHANGE = ["cambios", "opcion", "corregir"];
/** PLA-351: his change request on a stop, newer than its delivery (the server only sends one that is), or null. */
const changeOf = (s: Stop) => (s.answer && CHANGE.includes(s.answer.verdict) && (!s.at || s.answer.at >= s.at) ? s.answer : null);
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

/**
 * The icon of one stop of the idea. Built, the stops are history (done or not). Not built yet:
 *   - the stop it is at waits for him (you) or someone works it (live);
 *   - PLA-351: a delivered stop he sent back with changes (cambios, an option, «Corregir») is live again while it is
 *     where the idea is, and to redo while the idea is before it; so is a delivered stop at the idea that is older
 *     than an earlier stop's new delivery (Artist delivered Diseño again; Plan is next, on its old delivery);
 *   - a delivered stop ahead of the idea (state todo) is to redo: the idea went back before it;
 *   - otherwise a delivered stop is done and the rest is to do. An idea never sent back draws as before.
 */
function stopIcon(s: Stop, i: number, all: Stop[], state: IdeaDetail["state"], built: boolean): RielIcon {
  if (s.skipped) return "skip";
  if (built) return s.delivered ? "done" : "todo";
  const waitsYou = s.state === "here" && (state === "espera" || (s.stop === "lista" && state === "quieta"));
  if (waitsYou) return "you";
  if (!s.delivered) return s.state === "here" ? "live" : "todo";
  if (s.state === "todo") return "redo";
  const stale = all.slice(0, i).some((p) => p.delivered && p.stop !== "buzon" && ms(p.at) > ms(s.at));
  if (changeOf(s) || (s.state === "here" && stale)) return s.state === "here" ? "live" : "redo";
  return "done";
}

/** The rail of an initiative's ficha. fmt writes a time (HH:MM, or a day and a time when it is not today). */
export function rielOf(d: Pick<IdeaDetail, "kind" | "stops" | "built" | "trail" | "state" | "stop" | "sources">, fmt: Fmt): Riel {
  const t = w();
  const b = d.built ?? null;
  // PLA-63: an initiative that never was an idea has no stops; an idea always shows its own (PLA-I102-1).
  const alone = !!b && !d.stops.some((s) => s.delivered);
  const order: PageId[] = ["resumen"];

  // The idea's stops. Built, they are history; not built yet, the stop it is at waits for someone.
  const ordered = [...(d.trail ?? [])].reverse().find((x) => x.kind === "construir")?.at ?? null;
  // Built, «Lista» is his yes: done at the time he said «Constrúyelo», even when no delivery is on record for it.
  const shown = (alone ? [] : d.stops).map((s) => (b && s.stop === "lista" && !s.delivered ? { ...s, delivered: true, by: "owner", at: ordered ?? s.at } : s));
  const stopIcons = shown.map((s, i) => stopIcon(s, i, shown, d.state, !!b));
  const camino: RielItem[] = shown.map((s, i) => {
    const name = !b && s.stop === "buzon" ? t.asked : t.stops[s.stop];
    const icon = stopIcons[i]!;
    const by = who(s.by) || "—";
    const at = s.at ? fmt(s.at) : null;
    const next = shown[i + 1];
    const nextIcon = stopIcons[i + 1];
    // PLA-I111-1: a skipped stop is behind the idea once a later stop is delivered: the line runs solid through it.
    const behind = (x: RielIcon) => x === "done" || x === "skip";
    const line: RielLine = !next ? "none" : behind(icon) && (next.delivered || nextIcon === "skip") && nextIcon !== "redo" && nextIcon !== "live" ? "solid" : "dash";
    if (icon === "skip") return { id: s.stop, name, meta: t.skipped, icon, tone: icon, line, time: null, tip: t.skippedTip(name, s.skipped?.why ?? null) };
    // PLA-351: a stop being redone carries the time he asked for it, a stop to redo none (no check, no old time).
    if (icon === "live" && s.delivered) {
      const asked = changeOf(s) ? fmt(changeOf(s)!.at) : null;
      return { id: s.stop, name, meta: null, icon, tone: icon, line, time: asked, tip: t.redoing(name, asked) };
    }
    if (icon === "redo") return { id: s.stop, name, meta: null, icon, tone: icon, line, time: null, tip: t.redo(name, at) };
    return { id: s.stop, name, meta: null, icon, tone: icon, line, time: s.delivered && at ? at : null, tip: s.delivered && at ? t.deliveredBy(name, by, at) : name };
  });
  for (const c of camino) order.push(c.id);
  const first = d.stops.find((s) => s.stop === "buzon")?.at ?? null;
  const caminoMs = b?.tiempo?.before_ms ?? (first && ordered ? Date.parse(ordered) - Date.parse(first) : null);
  // Under a minute is noise from records written together (a seeded or imported idea): no time rather than «0 s».
  const caminoTime = camino.length && caminoMs !== null && caminoMs >= 60_000 ? duracion(caminoMs) : null;

  // The steps.
  const raw = b?.steps ?? [];
  const crono = new Map((b?.tiempo?.steps ?? []).map((c) => [c.key, c]));
  const icons = raw.map(stepIcon);
  const steps: RielStep[] = raw.map((s, i) => {
    const icon = icons[i]!;
    const next = icons[i + 1];
    const line: RielLine = next === undefined ? "dash" : icon === "ok" && next !== "todo" ? "solid" : "dash";
    const c = crono.get(s.key);
    const time = icon === "ok" && c?.end ? fmt(c.end) : null;
    const meta = stepMeta(s);
    return { id: `paso:${s.key}`, key: s.key, n: i + 1, name: stepName(s.title), full: s.title, meta, icon, tone: icon, line, time, tip: `${i + 1} · ${s.title} · ${meta}`, pr: s.pr?.number ?? null, building: stepBuilding(s) };
  });
  // An idea's Construcción and Publicado are what comes after «Constrúyelo»: drawn, not pages yet (PLA-I102-1).
  if (b) order.push("construccion");
  for (const s of steps) order.push(s.id);

  // Publicado.
  const pubIcon: RielIcon = b?.published_at ? "ok" : b?.deploy?.state === "error" ? "you" : "todo";
  const publicado: RielItem = {
    id: "publicado",
    name: t.publicado,
    meta: b?.published_at ? t.pubAt(fmt(b.published_at)) : b?.deploy?.state === "error" ? t.pubFailed : t.pubNot,
    icon: pubIcon,
    tone: pubIcon,
    line: "none",
    time: null,
    tip: b?.published_at ? t.pubAt(fmt(b.published_at)) : t.pubTip,
  };
  if (b) order.push("publicado");
  order.push("historial", "docs");

  const done = steps.filter((s) => s.icon === "ok").length;
  const toca = steps.filter((s) => s.icon === "you").length + camino.filter((c) => c.icon === "you").length + (pubIcon === "you" ? 1 : 0);
  return {
    idea: !b,
    toca,
    camino,
    caminoTime,
    construyelo: ordered ? fmt(ordered) : null,
    steps,
    done,
    total: b?.total ?? steps.length,
    publicado,
    // PLA-I94-5: the same rows Historial lists (the idea's trail and the initiative's activity, machines included).
    historial: historyOf(d).length,
    docs: d.stops.filter((s) => s.doc).length,
    fuentes: b ? null : (d.sources?.length ?? 0),
    order,
  };
}

/** The pages before and after one, for the arrows in a page's head (none past either end). */
export function neighbours(order: PageId[], at: PageId): { prev: PageId | null; next: PageId | null } {
  const i = order.indexOf(at);
  if (i < 0) return { prev: null, next: null };
  return { prev: order[i - 1] ?? null, next: order[i + 1] ?? null };
}

/** The page the ficha opens on: Resumen, always (PLA-IDEA44: «Resumen es la primera pestaña»). */
export const firstPage = (): PageId => "resumen";

export type HeadState = { tone: "you" | "live" | "ok" | "bad" | "calm"; text: string };
/** PLA-I102-1: the seat that works each stop of an idea. */
const STOP_SEAT: Record<PedidoStop, string> = { buzon: "product-owner", entendido: "product-owner", investigacion: "research", diseno: "artist", plan: "product-owner", lista: "product-owner" };
export const stopSeat = (s: PedidoStop) => STOP_SEAT[s];

/** PLA-I102-1: the chip in an idea's head: where it stands and whether it waits for the owner. */
export function ideaHeadOf(d: Pick<IdeaDetail, "stop" | "state" | "status" | "guardada" | "question" | "promoted_to" | "fallo">): HeadState {
  const h = w().ideaHead;
  const stop = w().stops[d.stop];
  if (d.status !== "Open" && !d.promoted_to) return { tone: "bad", text: h.closed };
  if (d.guardada) return { tone: "calm", text: h.saved };
  if (d.question) return { tone: "you", text: h.asks };
  if (d.state === "valvula") return { tone: "live", text: h.passing };
  if (d.stop === "lista" && (d.state === "quieta" || d.state === "espera")) return { tone: "you", text: h.build };
  if (d.state === "espera") return { tone: "you", text: h.you(stop) };
  if (d.state === "trabajando") return { tone: "live", text: h.live(seatName(stopSeat(d.stop)), stop) };
  if (d.fallo) return { tone: "bad", text: h.failed(stop) };
  if (d.state === "cola") return { tone: "calm", text: h.queued(stop) };
  return { tone: "calm", text: h.quiet(stop) };
}

/** Who worked on it, in order of first appearance: the idea's stops, then Taller once there are steps. */
export function crewOf(d: Pick<IdeaDetail, "stops" | "built">): { role: string; name: string; ini: string }[] {
  const seen = new Set<string>();
  const out: { role: string; name: string; ini: string }[] = [];
  const add = (role: string) => {
    if (!role || role === "owner" || seen.has(role)) return;
    seen.add(role);
    const name = seatName(role);
    out.push({ role, name, ini: name === "PO" ? "PO" : name.slice(0, 1).toUpperCase() });
  };
  for (const s of d.stops) if (s.delivered && s.by) add(s.by);
  if (d.built?.steps.length) add("taller");
  return out;
}
