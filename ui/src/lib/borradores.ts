// PLA-I3-13 «Tres borradores»: the words and the pure shaping of the owner's data (src/api/sketches.ts: an idea's sketch
// rounds, and «Qué va a pasar» for work with no screen or a risky kind), tested without a browser. The word «Borrador»
// marks a sketch wherever its run, its branch or its copy shows. No page uses this yet: the screen's page is a later
// step. Pure: no "@/" imports, because node tests import this file.
import { defineWords, words, type Language } from "./i18n.js";

export type SketchStatus = "queued" | "running" | "done" | "failed" | "stopped" | "kept" | "discarded";
export type RoundStatus = "open" | "kept" | "discarded";
export type SketchRead = { id: string; n: number; angle: string; branch: string; status: SketchStatus; summary: string; output: string | null; diff: string | null; run_id: string | null; worktree: string | null; ended_at: string | null };
export type RoundRead = { id: string; key: string; status: RoundStatus; count: number; kept: string | null; pins: string[]; planner_run_id: string | null; created_at: string; closed_at: string | null; sketches: SketchRead[] };
export type TableCount = { table: string; before: number | null; after: number | null };
export type DryRunRead = { status: "done" | "no_copy" | "no_change" | "not_local" | "failed"; database: string | null; tables: TableCount[]; changed: number; note: string };
export type ServiceCheckRead = { service: string; twin: boolean; ok: boolean | null; note: string };
export type WhatHappensRead = { id: string; key: string; kind: string; fixed: string[]; changes: string; worst_case: string; undo: string; dry_run: DryRunRead | null; service_check: ServiceCheckRead | null; created_at: string };
export type StartRead = { lane: "sketch"; round: RoundRead } | { lane: "what_happens"; why: "risky" | "no_screen" | "screen"; kind: string; record: WhatHappensRead };

export const BORRADOR_WORDS = defineWords({
  es: {
    borrador: "Borrador",
    borradores: "Borradores",
    sketch: (n: number) => `Borrador ${n}`,
    start: "Hacer borradores",
    startHelp: "Hasta tres versiones desechables de esta idea, a la vez, para que elijas una. No tocan tus datos ni tus claves, y nada de ellas se publica.",
    angles: { a: "Lo más simple", b: "Otra forma", c: "La más atrevida" } as Record<string, string>,
    status: {
      queued: "En cola",
      running: "Armándose",
      done: "Listo para ver",
      failed: "No se pudo armar",
      stopped: "Detenido",
      kept: "Te quedaste con este",
      discarded: "Descartado",
    } as Record<SketchStatus, string>,
    round: { open: "Esperando que elijas uno", kept: "Elegiste uno", discarded: "Descartados" } as Record<RoundStatus, string>,
    keep: "Quedarme con este",
    pinsLabel: "¿Qué tiene de malo?",
    pinsHelp: "Una cosa por línea. Con esto y el borrador que elegiste se escriben los comportamientos.",
    discardAll: "No me sirve ninguno",
    nextStep: "Ahora se escriben los comportamientos de la idea a partir del borrador que elegiste y de lo que marcaste.",
    neverLands: "Es un borrador: no se guarda en el código ni se publica.",
    // «Qué va a pasar»
    whatHappens: "Qué va a pasar",
    why: { risky: "Esto toca algo delicado, así que en vez de borradores te cuento qué va a pasar.", no_screen: "Esto no tiene pantalla, así que en vez de borradores te cuento qué va a pasar." } as Record<string, string>,
    changes: "Qué cambia",
    worstCase: "Lo peor que puede pasar",
    undo: "Cómo se deshace",
    dryRun: "Ensayo en una copia de tus datos",
    table: "Tabla",
    before: "Antes",
    after: "Después",
    unknown: "—",
    serviceCheck: "Conexión de prueba",
  },
  en: {
    borrador: "Draft",
    borradores: "Drafts",
    sketch: (n: number) => `Draft ${n}`,
    start: "Make drafts",
    startHelp: "Up to three throwaway versions of this idea, at once, for you to pick one. They touch none of your data or keys, and nothing of them is published.",
    angles: { a: "The simplest", b: "Another shape", c: "The boldest" } as Record<string, string>,
    status: {
      queued: "Queued",
      running: "Being built",
      done: "Ready to see",
      failed: "Could not be built",
      stopped: "Stopped",
      kept: "You kept this one",
      discarded: "Discarded",
    } as Record<SketchStatus, string>,
    round: { open: "Waiting for you to pick one", kept: "You picked one", discarded: "Discarded" } as Record<RoundStatus, string>,
    keep: "Keep this one",
    pinsLabel: "What is wrong with it?",
    pinsHelp: "One thing per line. The idea's behaviours are written from this and the draft you kept.",
    discardAll: "None of them works for me",
    nextStep: "Now the idea's behaviours are written from the draft you kept and what you marked.",
    neverLands: "It is a draft: it is not saved to the code or published.",
    whatHappens: "What will happen",
    why: { risky: "This touches something delicate, so instead of drafts here is what will happen.", no_screen: "This has no screen, so instead of drafts here is what will happen." } as Record<string, string>,
    changes: "What changes",
    worstCase: "The worst that can happen",
    undo: "How to undo it",
    dryRun: "Dry run on a copy of your data",
    table: "Table",
    before: "Before",
    after: "After",
    unknown: "—",
    serviceCheck: "Test connection",
  },
});

/** A sketch's local branch (borrador/<key>-<n>, src/runner/sketch-run.ts). */
export const isSketchBranch = (branch: string | null | undefined): boolean => !!branch && branch.startsWith("borrador/");

/** A run, branch or copy that belongs to a sketch: the runner view's kind or lane, or the branch name. */
export function isSketch(x: { kind?: string | null; lane?: string | null; branch?: string | null }): boolean {
  return x.kind === "borrador" || x.lane === "sketch" || isSketchBranch(x.branch);
}

/** The label a run or branch shows, with «Borrador» in front of anything that belongs to a sketch. */
export function sketchMark(label: string, x: { kind?: string | null; lane?: string | null; branch?: string | null }, language?: Language): string {
  if (!isSketch(x)) return label;
  const w = words(BORRADOR_WORDS, language);
  return label.trim() ? `${w.borrador} · ${label}` : w.borrador;
}

/** «Borrador 2 · Otra forma». */
export function sketchTitle(s: Pick<SketchRead, "n" | "angle">, language?: Language): string {
  const w = words(BORRADOR_WORDS, language);
  const angle = w.angles[s.angle];
  return angle ? `${w.sketch(s.n)} · ${angle}` : w.sketch(s.n);
}

export const canKeep = (round: Pick<RoundRead, "status">, s: Pick<SketchRead, "status">): boolean => round.status === "open" && s.status === "done";

/** Pins as the route takes them: one per line, empty lines dropped. */
export const pinsOf = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** The dry run's table as rows the screen shows: changed rows first, then the rest, each with its numbers as text. */
export function dryRunRows(d: DryRunRead | null, language?: Language): { table: string; before: string; after: string; changed: boolean }[] {
  if (!d) return [];
  const w = words(BORRADOR_WORDS, language);
  const fmt = (n: number | null) => (n == null ? w.unknown : String(n));
  const rows = d.tables.map((t) => ({ table: t.table, before: fmt(t.before), after: fmt(t.after), changed: t.before !== t.after }));
  return [...rows.filter((r) => r.changed), ...rows.filter((r) => !r.changed)];
}

/** The «Qué va a pasar» sections in the order the screen shows them; the dry run and the connection only when present. */
export function whatHappensSections(r: WhatHappensRead, language?: Language): { title: string; text: string }[] {
  const w = words(BORRADOR_WORDS, language);
  return [
    { title: w.changes, text: r.changes },
    { title: w.worstCase, text: r.worst_case },
    { title: w.undo, text: r.undo },
    ...(r.dry_run ? [{ title: w.dryRun, text: r.dry_run.note }] : []),
    ...(r.service_check ? [{ title: w.serviceCheck, text: r.service_check.note }] : []),
  ];
}

/** What a queued or live run is called on the screen: «Borrador» for a sketch, else its title, ticket or the fallback. */
export function runLabel(run: { kind?: string | null; lane?: string | null; title?: string | null; ticket?: string | null }, fallback: string, language?: Language): string {
  if (isSketch(run)) return sketchMark("", run, language);
  return run.title ?? run.ticket ?? fallback;
}
