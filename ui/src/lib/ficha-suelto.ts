// PLA-I106-5: a loose step (a ticket that is no phase of an initiative) opened in the ficha's frame, as data. The
// rail is the step's own road (Por hacer · Taller · QA · Revisión · Te toca · Hecho) lit up to where it stands, with
// the time it reached each station when its moves say so; the page is the initiative's step page (the same PasoView
// the cards of ficha-paso.tsx draw), built from the ticket's own read; plus its evidence, where its time went (from
// its own status moves), what the board says of it and the chip of the head. Pure, tested without a browser
// (test/i106-5-suelto.test.ts).
import type { Etapa } from "./api.js";
import type { CronoBar, Tramo } from "./cronometro.js";
import { duracion } from "./cronometro.js";
import { columnOf, ETAPAS_WORDS, statusEtapa, statusWord, type StationId } from "./etapas.js";
import { getLanguage, words, type Language } from "./i18n.js";
import { deliveredStatus, probarOf, solaLine, soloAtOf, type ListoItem, type PasoView } from "./ficha-paso.js";
import { stepIcon, type HeadState, type RielIcon, type RielLine } from "./ficha-riel.js";
import { FICHA_SUELTO_WORDS } from "./ficha-suelto-words.js";
import { prChip } from "./paso.js";
import { stationsView, type PasoTone } from "./paso-ficha.js";

const w = (language?: Language) => words(FICHA_SUELTO_WORDS, language);

export type SueltoPage = "paso" | "historial" | "docs";
export const SUELTO_PAGES: SueltoPage[] = ["paso", "historial", "docs"];
/** The page an address asks for (`parte=historial`), else the step itself. */
export const sueltoPage = (raw: string | null | undefined): SueltoPage => (SUELTO_PAGES.includes(raw as SueltoPage) ? (raw as SueltoPage) : "paso");

type Move = { type: string; at: string; payload: Record<string, unknown> };
const str = (p: Record<string, unknown>, k: string) => (typeof p[k] === "string" && p[k] ? (p[k] as string) : null);

/** The step's status over time, oldest first: where it was created, then every move the log kept. */
export function movesOf(log: Move[] | null | undefined): { at: string; status: string }[] {
  const out: { at: string; status: string }[] = [];
  for (const e of [...(log ?? [])].sort((a, b) => a.at.localeCompare(b.at))) {
    const to = e.type === "task.created" ? str(e.payload, "status") : e.type === "task.status" || e.type === "task.updated" || e.type === "task.delegated_move" ? (str(e.payload, "to") ?? str(e.payload, "status")) : null;
    if (to && out[out.length - 1]?.status !== to) out.push({ at: e.at, status: to });
  }
  return out;
}

const stationOf = (status: string): StationId | null => {
  const e = statusEtapa(status);
  return e ? columnOf({ etapa: e }) : null;
};

// ---- the rail

/** bad: stuck where it stands; here: where it stands with nobody on it. The rest are the rail's own icons. */
export type SueltoIcon = RielIcon | "bad" | "here";
export type SueltoStop = { id: StationId; name: string; meta: string | null; icon: SueltoIcon; line: RielLine; time: string | null; on: boolean; tone: "you" | "live" | "ok" | "" };

/** The step's road: each station done, where it stands (amber when it waits on the owner, violet while someone
 *  works it, red when stuck) or still ahead; who holds it under the station it is at; the time it got to each one
 *  when the log tells. */
export function recorridoOf(e: Etapa | null, tone: PasoTone, log: Move[] | null | undefined, now: number, fmt: ((iso: string) => string) | null = null, language: Language = getLanguage()): SueltoStop[] {
  const { cells, at } = stationsView(e, now, language);
  const reached = new Map<StationId, string>();
  for (const m of movesOf(log)) {
    const s = stationOf(m.status);
    if (s) reached.set(s, m.at);
  }
  const finished = cells[at]?.state === "done";
  return cells.map((c, i): SueltoStop => {
    const here = c.state === "here";
    const icon: SueltoIcon = c.state === "todo" ? "todo" : c.state === "done" ? (finished && i === at ? "ok" : "done") : tone === "you" ? "you" : tone === "live" ? "live" : tone === "bad" ? "bad" : "here";
    const next = cells[i + 1];
    const line: RielLine = !next ? "none" : next.state === "todo" ? "dash" : "solid";
    const t = c.state === "todo" ? null : (reached.get(c.id) ?? null);
    return {
      id: c.id,
      name: c.name,
      meta: here || (finished && i === at) ? c.who || null : null,
      icon,
      line,
      time: t && fmt ? fmt(t) : null,
      on: here || (finished && i === at),
      tone: here ? (tone === "you" ? "you" : tone === "live" ? "live" : "") : finished && i === at ? "ok" : "",
    };
  });
}

/** The chip in the head: whose turn it is, in the «Ahora» label's words. */
export function sueltoHead(ahora: { tone: PasoTone; label: string }): HeadState {
  return { tone: ahora.tone === "done" ? "ok" : ahora.tone, text: ahora.label };
}

// ---- stuck (PLA-I107-2)

/** The server's read of a stuck step (src/state/stalled.ts): its seat ended runs holding it without moving it, past
 *  the loop's limit, so the loop wakes nobody there any more. */
export type Atasco = { agent: { slug: string; name: string; role: string | null }; turns: number; since: string | null; said: string | null };

const roleWord = (role: string | null | undefined, name: string, language: Language) => (role ? (words(ETAPAS_WORDS, language).roles[role] ?? name) : name);
/** Who, as the head says it: «El PO», «Taller». */
const sujeto = (a: Atasco["agent"], language: Language) => (a.role === "product-owner" ? w(language).elPo : roleWord(a.role, a.name, language));

/** «Ahora» for a stuck step: the opposite of «Lista para empezar. Nadie lo trabaja ahora.», which is what it said. */
export function atoradoAhora(s: Atasco, now: number, fmt: ((iso: string) => string) | null = null, language: Language = getLanguage()): { tone: PasoTone; label: string; text: string; detail: string } {
  const x = w(language);
  const since = s.since ? Date.parse(s.since) : NaN;
  return {
    tone: "bad",
    label: x.atorado,
    text: x.atoradoText(sujeto(s.agent, language), s.turns),
    detail: Number.isFinite(since) && now > since ? x.atoradoDetail(duracion(now - since), fmt && s.since ? fmt(s.since) : null) : "",
  };
}

/** The rail of a stuck step: under the station it stands at, who tried it and how many times. */
export function atoradoStops(stops: SueltoStop[], s: Atasco, language: Language = getLanguage()): SueltoStop[] {
  const meta = w(language).atoradoStop(roleWord(s.agent.role, s.agent.name, language), s.turns);
  return stops.map((st) => (st.on && st.icon === "bad" ? { ...st, meta } : st));
}

/** «Quién lo tiene»: who works it now; else, for a stuck step, its seat that cannot go on; else its owner. Null: nobody. */
export function quienLoTiene(live: string | null, owner: { name: string; role: string } | null | undefined, s: Atasco | null | undefined, language: Language = getLanguage()): string | null {
  if (live) return live;
  if (s) return w(language).noSigue(roleWord(s.agent.role, s.agent.name, language));
  return owner ? roleWord(owner.role, owner.name, language) : null;
}

export type Salida = "taller" | "po" | "yo" | "descartar";
/** The ways out of a stuck step, as the server allows them (src/api/destrabar.ts salidasOf): the other seat when there
 *  is one, then «Lo hago yo» and «Descartar». */
export function salidasOf(role: string | null): Salida[] {
  return [...(role === "product-owner" ? (["taller"] as const) : role === "taller" ? (["po"] as const) : []), "yo", "descartar"];
}
/** The quote under the card: the last thing the seat said, by role word. Null when it said nothing. */
export function dijoLine(s: Atasco, language: Language = getLanguage()): string | null {
  const said = s.said?.trim();
  return said ? w(language).dijo(sujeto(s.agent, language).replace(/^(El|The) /, (m) => m.toLowerCase()), said.replace(/[.\s]+$/, "")) : null;
}

// ---- where the time went

const TRAMO_OF: Record<string, Tramo> = { "In progress": "construye", "In review": "verifica", "Needs owner": "dueno", Blocked: "detenido" };
const ORDER = ["In progress", "In review", "Needs owner", "Blocked"];

/** Where the step's time went, from its own moves: how long it was being built, in review, waiting for the owner
 *  and blocked, since it was first taken. Null when the log does not tell (never taken, or its first moves are older
 *  than what the read keeps). */
export function tiempoOf(log: Move[] | null | undefined, logTotal: number | null | undefined, now: number, language: Language = getLanguage()): { time: string; bars: CronoBar[] } | null {
  if ((logTotal ?? 0) > (log?.length ?? 0)) return null;
  const moves = movesOf(log);
  const start = moves.findIndex((m) => m.status === "In progress");
  if (start < 0) return null;
  const sums = new Map<string, number>();
  for (let i = start; i < moves.length; i++) {
    const m = moves[i]!;
    if (!(m.status in TRAMO_OF)) continue;
    const end = moves[i + 1] ? Date.parse(moves[i + 1]!.at) : now;
    sums.set(m.status, (sums.get(m.status) ?? 0) + Math.max(0, end - Date.parse(m.at)));
  }
  const total = [...sums.values()].reduce((a, b) => a + b, 0);
  if (!total) return null;
  const bars = ORDER.filter((s) => (sums.get(s) ?? 0) > 0).map((s): CronoBar => {
    const ms = sums.get(s)!;
    return { tramo: TRAMO_OF[s]!, label: s === "Blocked" ? w(language).timeBlocked : statusWord(s, language), ms, pct: Math.round((ms / total) * 1000) / 10, text: duracion(ms) };
  });
  return { time: duracion(total), bars };
}

// ---- the page

type Ticket = {
  key: string;
  title: string;
  status: string;
  checks: { text: string; done: boolean; waived?: unknown; waiting_photos?: boolean }[];
  results: { kind: string; cite: string; verdict?: string; at?: string; branch?: string | null }[];
  branch?: string | null;
  pr?: { number: number | null; url: string; state?: string | null } | null;
  log: Move[];
  log_total?: number;
};

/** The step page's view (the one ficha-paso.tsx draws for a step of an initiative) for a loose ticket. ahora: the
 *  «Ahora» label and tone; pasos: the delivery sample's ways to try it. */
export function sueltoPaso(t: Ticket, e: Etapa | null, ahora: { tone: PasoTone; label: string }, opts: { now: number; fmt?: ((iso: string) => string) | null; pasos?: readonly string[] | null; language?: Language }): PasoView {
  const language = opts.language ?? getLanguage();
  const x = w(language);
  // A waived check says who let it go and why on its own line (the page adds it), so the card's «Sin comprobar» is bare.
  const listo: ListoItem[] = t.checks.map((k) => (k.waived ? { text: k.text, done: false, waived: "" } : k.waiting_photos && !k.done ? { text: k.text, done: false, waiting: true as const } : { text: k.text, done: k.done }));
  const time = tiempoOf(t.log, t.log_total, opts.now, language);
  const icon: RielIcon = ahora.tone === "you" ? "you" : stepIcon({ etapa: e?.etapa ?? null, status: t.status });
  const pr = t.pr?.url && t.pr.number ? { number: t.pr.number, url: t.pr.url, state: t.pr.state ?? "open" } : null;
  const prState = t.pr?.url ? prChip(t.status, t.pr.state) : null;
  const eye = [ahora.label, t.pr?.url ? (t.pr.number ? `PR #${t.pr.number}` : "PR") : null, prState ? x.prState[prState] : null, time?.time ?? null].filter(Boolean).join(" · ");
  return {
    key: t.key,
    n: 1,
    total: 1,
    title: t.title,
    icon,
    eye,
    chip: { tone: icon, text: ahora.label },
    pr,
    waits: ahora.tone === "you",
    listo,
    count: listo.length ? { done: listo.filter((c) => c.done === true).length, total: listo.length } : null,
    probar: probarOf(opts.pasos),
    time: time?.time ?? null,
    bars: time?.bars ?? [],
    // PLA-I107-4: what the step was verified with, newest first, passes first; never a result of a branch it left.
    evidence: [...t.results]
      .filter((r) => !(t.branch && r.branch && r.branch !== t.branch))
      .sort((a, b) => Number(b.verdict === "pass") - Number(a.verdict === "pass") || (b.at ?? "").localeCompare(a.at ?? ""))
      .map((r) => ({ kind: r.kind, cite: r.cite })),
    sola: solaLine(soloAtOf(t.log), opts.fmt ?? null),
    delivered: deliveredStatus(t.status),
  };
}

// ---- evidence

// PLA-I107-4: otherBranch: the result is of a branch the step does not use any more (it moved to another one), so it
// no longer counts; shown faded with why. Only for the screen: what may enter review is the server's rule, unchanged.
export type EvidenciaRow = { id: string; verdict: "pass" | "fail" | "warn"; cite: string; at: string; stale: boolean; otherBranch: boolean };
type ResultIn = { id: string; verdict: string; cite: string; at: string; stale_for_head?: boolean | null; branch?: string | null; ticked_checks?: number[] };
/** Every result, newest first. branch: the step's own branch now. */
export function evidenciaOf(results: ResultIn[], branch: string | null = null): EvidenciaRow[] {
  return [...results]
    .map((r) => {
      const otherBranch = !!branch && !!r.branch && r.branch !== branch;
      return { id: r.id, verdict: r.verdict === "pass" ? "pass" : r.verdict === "fail" ? "fail" : "warn", cite: r.cite, at: r.at, stale: !otherBranch && !!r.stale_for_head, otherBranch } as EvidenciaRow;
    })
    // What no longer counts goes last, whatever its time: the step's own results first.
    .sort((a, b) => Number(a.otherBranch) - Number(b.otherBranch) || b.at.localeCompare(a.at));
}

const CITE_MAX = 90;
/** A result's text cut for one line: at a word, never mid-word. */
const shortCite = (cite: string): string => {
  const one = cite.replace(/\s+/g, " ").trim();
  if (one.length <= CITE_MAX) return one;
  const cut = one.slice(0, CITE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > CITE_MAX * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:·-]+$/, "")}…`;
};
/** PLA-I107-4: under each ticked check of «Listo cuando», the result that ticked it and when (the newest one, if several).
 *  all: when every ticked check (two or more) was closed by one result, it is said once under the list, not per check. */
export function cierreOf(checks: { n: number; done: boolean }[], results: ResultIn[], fmt: ((iso: string) => string) | null, language: Language = getLanguage()): { each: (string | null)[]; all: string | null } {
  const x = w(language);
  const newest = [...results].sort((a, b) => b.at.localeCompare(a.at));
  const by = checks.map((c) => (c.done ? (newest.find((r) => r.ticked_checks?.includes(c.n)) ?? null) : null));
  const ticked = by.filter((r): r is ResultIn => !!r);
  const one = ticked.length > 1 && ticked.length === checks.filter((c) => c.done).length && ticked.every((r) => r.id === ticked[0]!.id) ? ticked[0]! : null;
  if (one) return { each: checks.map(() => null), all: x.cerroTodos(ticked.length, shortCite(one.cite), fmt ? fmt(one.at) : null) };
  return { each: by.map((r) => (r ? x.cerro(shortCite(r.cite), fmt ? fmt(r.at) : null) : null)), all: null };
}

// ---- what the board says

type Blocker = { type: string; satisfied: boolean; task?: string; status?: string; text?: string; env?: string; flag?: string; at?: string; name?: string };
export type TableroRow = { id: "estado" | "prioridad" | "quien" | "espera" | "nota"; label: string; value: string };

/** What a blocked step waits on, one phrase each; titleOf names another step by its title when the board has it. */
export function esperaOf(blockers: Blocker[] | null | undefined, titleOf: (key: string) => string | null, fmt: ((iso: string) => string) | null = null, language: Language = getLanguage()): string[] {
  const x = w(language);
  return (blockers ?? [])
    .filter((b) => !b.satisfied)
    .map((b) =>
      b.type === "task" && b.task
        ? x.waitsTask(titleOf(b.task) ?? b.task, statusWord(b.status ?? "", language))
        : b.type === "human_action" && b.text
          ? b.text
          : b.type === "time_after" && b.at
            ? x.waitsDate(fmt ? fmt(b.at) : b.at)
            : b.type === "metric_gte" && b.name
              ? x.waitsMetric(b.name)
              : (b.type === "env" || b.type === "env_flag") && (b.flag || b.env)
                ? x.waitsSetting(b.flag ?? b.env!)
                : "",
    )
    .filter(Boolean);
}

/** «En el tablero»: its status, its priority, who holds it and what it waits on. Only what the ticket says. */
export function tableroOf(t: { status: string; priority: string | null; blocked_note: string | null; blocked_by?: Blocker[] }, holder: string | null, titleOf: (key: string) => string | null, fmt: ((iso: string) => string) | null = null, language: Language = getLanguage()): TableroRow[] {
  const x = w(language);
  const rows: TableroRow[] = [{ id: "estado", label: x.estado, value: statusWord(t.status, language) }];
  if (t.priority) rows.push({ id: "prioridad", label: x.prioridad, value: t.priority });
  rows.push({ id: "quien", label: x.quien, value: holder ?? x.nadie });
  const waits = esperaOf(t.blocked_by, titleOf, fmt, language);
  if (waits.length) rows.push({ id: "espera", label: x.espera, value: waits.join(" · ") });
  if (t.blocked_note?.trim()) rows.push({ id: "nota", label: x.nota, value: t.blocked_note.trim() });
  return rows;
}

/** A blocked step says why in one line: the board's reason, else what it waits on, else its note. */
export function bloqueoLine(reason: string | null | undefined, rows: TableroRow[], language: Language = getLanguage()): string {
  const why = reason?.trim() || rows.find((r) => r.id === "espera")?.value || rows.find((r) => r.id === "nota")?.value || "";
  return why ? (/[.!?]$/.test(why) ? why : `${why}.`) : w(language).blockedBare;
}

// ---- the list's arrows

/** The rows before and after this one in the list's order (null at an end, or when the row is not in the list). */
export function vecinos<T extends { key: string }>(rows: T[], key: string): { prev: T | null; next: T | null } {
  const i = rows.findIndex((r) => r.key === key);
  if (i < 0) return { prev: null, next: null };
  return { prev: rows[i - 1] ?? null, next: rows[i + 1] ?? null };
}
