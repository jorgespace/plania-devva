// PLA-I100-2: the Claude sign-in of a machine ends on a known date, and every run says which. The CLI writes it in the
// result event (credential_expires_at, an ISO time; seen on every run of 2026-12-10 three days before it ended) and, on
// the terminal, a warning that suggests `claude setup-token` for unattended jobs. Plania used to notice only once runs
// failed (src/runner/signed-out.ts), so an owner who does not program found every run failing with no warning.
//
// Each finished run hands its reading here. Within SIGN_IN_WARN_DAYS of the end, one card for the owner: a ticket in
// Plania's own project (PLANIA_PROMPTS_PROJECT, else the run's project) whose human action, in plain words, says the
// date and what to do. The next run with the same date finds the open card and writes nothing. A reading that shows the
// sign-in renewed (a later date, outside the window) closes the card, so a stale one does not linger. A session never
// signs in for the owner.
import { hostname } from "node:os";
import type { Project } from "../db/schema.js";
import type { Ctx } from "../mcp/tx.js";
import { ST } from "../state/status.js";
import { defineWords, say } from "../words.js";
import type { Language } from "../language.js";
import type { Db } from "../db/client.js";
import { readerOf } from "../store/port.js";

/** How many days before the end the owner hears about it. */
export const SIGN_IN_WARN_DAYS = 5;
const DAY = 86_400_000;

export type SignInEnding = { at: Date; date: string; days: number };

/** The ending when it falls inside the warning window and has not passed; null otherwise (or for no reading). */
export function signInEndingOf(expiresAt: string | null | undefined, now: Date = new Date()): SignInEnding | null {
  const at = expiresAt ? new Date(expiresAt) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  const left = at.getTime() - now.getTime();
  if (left <= 0 || left > SIGN_IN_WARN_DAYS * DAY) return null;
  return { at, date: at.toISOString().slice(0, 10), days: Math.max(1, Math.ceil(left / DAY)) };
}

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayEs = (iso: string) => `${Number(iso.slice(8, 10))} de ${MONTHS_ES[Number(iso.slice(5, 7)) - 1]}`;
const dayEn = (iso: string) => `${MONTHS_EN[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

export const SIGN_IN_WORDS = defineWords({
  es: {
    title: (machine: string) => `La sesión de Claude en ${machine} está por vencer`,
    summary: (date: string) => `Vence el ${dayEs(date)}; después las corridas de esa máquina dejan de funcionar`,
    scope: (machine: string, date: string, days: number) =>
      `Claude avisó que la sesión de ${machine} vence el ${dayEs(date)} (en ${days} ${days === 1 ? "día" : "días"}). ` +
      `Cuando venza, ninguna corrida de esa máquina va a poder trabajar hasta que alguien vuelva a iniciar sesión.\n\n` +
      `Plania no inicia sesión por ti. La guía de instalación explica cómo dejar una sesión que no vence para trabajos sin nadie frente a la máquina.`,
    action: (machine: string, date: string) =>
      `Antes del ${dayEs(date)}, en ${machine}: abre la Terminal, escribe claude y vuelve a iniciar sesión con tu cuenta. Así las corridas siguen sin parar.`,
    renewed: (date: string) => `La sesión se renovó: ahora vence el ${dayEs(date)}. No hace falta hacer nada.`,
    check: "Las corridas de esa máquina leen una sesión que no vence en los próximos días",
  },
  en: {
    title: (machine: string) => `The Claude sign-in on ${machine} is about to end`,
    summary: (date: string) => `It ends on ${dayEn(date)}; after that, runs on that machine stop working`,
    scope: (machine: string, date: string, days: number) =>
      `Claude said the sign-in on ${machine} ends on ${dayEn(date)} (in ${days} ${days === 1 ? "day" : "days"}). ` +
      `Once it ends, no run on that machine can work until someone signs in again.\n\n` +
      `Plania never signs in for you. The install guide explains how to set up a sign-in that does not end, for unattended work.`,
    action: (machine: string, date: string) =>
      `Before ${dayEn(date)}, on ${machine}: open the Terminal, type claude and sign in again with your account. Runs then keep going.`,
    renewed: (date: string) => `The sign-in was renewed: it now ends on ${dayEn(date)}. Nothing to do.`,
    check: "Runs on that machine read a sign-in that does not end in the next few days",
  },
});

// SYSTEM_ACTOR of src/mcp/tx.ts, spelled here: a value import of tx.ts from the runner is an import cycle.
const CTX: Ctx = { actor: { agent: "plania", session_id: "system" }, system: true, tool: "runner.sign_in_ending" };
const CLOSE_CTX: Ctx = { actor: { agent: "plania", session_id: "plania-sign-in-ending" }, tool: "runner.sign_in_ending" };
const versionOf = async (db: Db, id: string) => (await readerOf(db).get("tasks", { id }))?.version;

async function homeOf(db: Db, fallback: Pick<Project, "id" | "slug"> | null, env: NodeJS.ProcessEnv): Promise<Pick<Project, "id" | "slug"> | null> {
  const own = env.PLANIA_PROMPTS_PROJECT || "plania";
  const found = await readerOf(db).get("projects", { slug: own });
  return found ? { id: found.id, slug: found.slug } : fallback;
}

export type SignInOutcome = { action: "none" | "raised" | "kept" | "closed"; key?: string };

/**
 * A run's reading of its sign-in's end: raise the card when it is near, keep the one already open, or close it once a
 * later reading shows the sign-in renewed. Never throws into the runner (the caller catches), never signs in.
 */
export async function noteSignInEnding(
  db: Db,
  input: { expiresAt: string | null | undefined; project: Pick<Project, "id" | "slug"> | null; machine?: string | null },
  o: { now?: Date; env?: NodeJS.ProcessEnv; language?: Language } = {},
): Promise<SignInOutcome> {
  if (!input.expiresAt) return { action: "none" };
  const env = o.env ?? process.env;
  const now = o.now ?? new Date();
  const machine = (input.machine || hostname()).replace(/\.local$/, "");
  const w = say(SIGN_IN_WORDS, o.language);
  const home = await homeOf(db, input.project, env);
  if (!home) return { action: "none" };
  const title = w.title(machine);
  const open = (await readerOf(db).find("tasks", { projectId: home.id, title })).find((t) => t.status !== ST.done && t.status !== ST.wontDo);
  const ending = signInEndingOf(input.expiresAt, now);
  const { createTask, setTask } = await import("../mcp/writes.js");
  if (!ending) {
    // Renewed: the reading is later than the window. A reading that already passed is the signed-out path's, not this.
    const at = new Date(input.expiresAt);
    if (!open || Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return { action: "none" };
    const date = at.toISOString().slice(0, 10);
    // The owner's step is moot once the sign-in is renewed; an open human action would hold Done (STEP_BLOCKED).
    // Through writeTx like every write: the event (blocker.resolved), the bus and the loop's wake-up.
    const steps = await readerOf(db).find("blockers", { taskId: open.id, type: "human_action", satisfiedAt: null });
    if (steps.length) {
      const { writeTx } = await import("../mcp/tx.js");
      const { resolveHumanAction } = await import("../mcp/blockers.js");
      await writeTx(db, home, CTX, async (tx, emit) => {
        for (const b of steps) await resolveHumanAction(tx, emit, home.id, b.id, { agent: "plania", session_id: "system" });
      });
    }
    // The card's check is what this reading shows: Plania records it and closes the card as done.
    const { addResult } = await import("../mcp/evidence.js");
    await addResult(db, { project: home.slug, key: open.key, kind: "verify", verdict: "pass", cite: w.renewed(date), check_ns: [1] }, CTX);
    // Done is not one of the server's own moves (src/state/transitions.ts SYSTEM_MOVES): Plania closes its card the way
    // an agent closes finished ops work, under its own name, with the result above as the evidence.
    await setTask(db, { project: home.slug, key: open.key, version: (await versionOf(db, open.id)) ?? 0, status: ST.done, note: w.renewed(date) } as never, CLOSE_CTX);
    return { action: "closed", key: open.key };
  }
  if (open) return { action: "kept", key: open.key };
  const made = (await createTask(
    db,
    {
      project: home.slug,
      title,
      summary: w.summary(ending.date),
      scope: w.scope(machine, ending.date, ending.days),
      work_type: "ops",
      origin: "discovered",
      status: ST.backlog,
      checks: [w.check],
      blocked_by: [{ human_action: { text: w.action(machine, ending.date) } }],
    } as never,
    { ...CTX, requestId: `sign-in-ending:${machine}:${ending.date}` },
  )) as { key: string };
  return { action: "raised", key: made.key };
}
