// PLA-I3-17: what the owner's new screen reads (GET /api/screen, docs/screen.md): the header's facts and the cards of Te
// toca. Facts only: the words are ui/src/lib/pantalla.ts. Every card comes from a record an existing route acts on:
//   antes     a ticket's proposed behaviours (the world's routes approve or retire one), its open sketch round (keep one)
//             and its latest «Qué va a pasar» record
//   listo     a finished delivery waiting for Aceptar (POST /api/company/decisions/:id), not one of the fixed kinds
//   siempre   a delivery of a fixed kind (payments, deleting data, sign-in, releases; src/asking/kinds.ts)
//   publicar  a release waiting (Publicar opens Compañía's own Publicar sheet), with its data changes and undo facts
//   deshacer  a release published in the last day that can be undone (the way back lives in Despliegue)
//   pensarlo  «Pensarlo mejor»'s question, its two options at most
//   pregunta  any other question that waits for the owner (a night mission that failed raises one of these)
// Decisions of other kinds (a PO's plan or proposal, a step of his, a lesson) stay in Compañía: `elsewhere` counts them.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { decisionsRead, type Decision } from "../api/company-decisions.js";
import { classifyTask } from "../asking/facts.js";
import { isFixed } from "../asking/levels.js";
import { prodEnvOf } from "../camino/prod.js";
import { effectiveConfig } from "../camino/config.js";
import { lastTurnPass } from "../jobs/turns.js";
import { lastReading, loadSettings, planView } from "../runner/limits.js";
import { readerOf } from "../store/port.js";
import { roundView } from "../sketches/round.js";
import { whatHappensView } from "../sketches/what-happens.js";
import { worldOn } from "../world/settings.js";
import { BEHAVIOURS_PER_CARD, type CardFacts, type UndoFacts } from "../../ui/src/lib/pantalla.js";
import type { FixedKindWord } from "../../ui/src/lib/pantalla-words.js";
import { readScreen } from "./setting.js";
import { CLOSED } from "../state/status.js";

export const DESHACER_WINDOW_MS = 24 * 3_600_000;
const ACCEPT = ["fusionar", "aceptar"];

export type ScreenCard = CardFacts;

export async function screenRead(db: Db, now = new Date()) {
  const r = readerOf(db);
  const settings = await loadSettings(db);
  const projects = await r.find("projects", {}, { orderBy: [{ column: "slug" }] });
  const bySlug = new Map(projects.map((p) => [p.slug, p]));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const plan = planView(await lastReading(db), settings.planGuardPct, now, settings.guardOverride);
  const pass = lastTurnPass();
  const agentNames = new Map((await r.find("agents", { slug: [...new Set((pass?.nobody ?? []).map((n) => n.agent).filter((x): x is string => !!x))] })).map((a) => [a.slug, a.name]));

  const cards: ScreenCard[] = [];
  let elsewhere = 0;
  const decisions = await decisionsRead(db, now);
  const deliberations = await r.find("deliberations", { status: "done" });
  const byQuestion = new Map(deliberations.filter((d) => d.questionId && d.result).map((d) => [d.questionId!, d]));

  for (const d of decisions.filter((x) => x.state === null)) {
    const p = d.project ? bySlug.get(d.project) : undefined;
    if (!p) continue;
    const base = { project: p.slug, project_title: p.title };
    if (d.kind === "release" && d.release) {
      cards.push({ kind: "publicar", id: d.id, ...base, steps: d.release.tickets.length, undo: await undoFacts(db, p, (d.release.migrations ?? []).length), from: d.release.from, into: d.release.into });
      continue;
    }
    if ((d.kind === "pr" || d.kind === "deliverable") && d.actions.some((a) => ACCEPT.includes(a))) {
      const key = keyOf(d);
      const t = key ? await r.get("tasks", { projectId: p.id, key }) : undefined;
      if (!t || !key) continue;
      const fixed = (await classifyTask(db, p, t)).fixed as FixedKindWord[];
      const card = { id: d.id, ...base, key, title: t.title, actions: d.actions, branch: t.branch };
      cards.push(fixed.length ? { kind: "siempre", ...card, fixed } : { kind: "listo", ...card, preview_url: d.preview_url });
      continue;
    }
    if (d.kind === "question") {
      const qid = d.id.replace(/^q-/, "");
      const del = byQuestion.get(qid);
      const key = d.ref ?? "";
      if (del?.result) {
        cards.push({ kind: "pensarlo", id: d.id, ...base, key, question: del.question, options: del.result.options, pick: del.result.pick, why: del.result.why });
        continue;
      }
      if (d.actions.length) {
        const q = await r.get("questions", { id: qid });
        cards.push({ kind: "pregunta", id: d.id, ...base, key, question: q?.question ?? d.title, options: d.options?.map((o) => ({ n: o.n, label: o.label })) ?? [] });
        continue;
      }
    }
    elsewhere += 1;
  }

  // «Antes de empezar»: open tickets with behaviours waiting for the owner, or an open sketch round.
  const proposed = await r.find("behaviours", { state: "proposed" }, { orderBy: [{ column: "createdAt" }] });
  const rounds = await r.find("sketchRounds", { status: "open" }, { orderBy: [{ column: "createdAt", desc: true }] });
  const taskIds = [...new Set([...proposed.map((b) => b.taskId), ...rounds.map((x) => x.taskId)])];
  for (const taskId of taskIds) {
    const t = await r.get("tasks", { id: taskId });
    const p = t ? byId.get(t.projectId) : undefined;
    if (!t || !p || (CLOSED as readonly string[]).includes(t.status)) continue;
    const mine = worldOn(p.settings) ? proposed.filter((b) => b.taskId === taskId) : [];
    const round = rounds.find((x) => x.taskId === taskId) ?? null;
    if (!mine.length && !round) continue;
    // The server keeps the planner's rule too: three on a card, the rest a count.
    const approved = worldOn(p.settings) ? await r.find("behaviours", { taskId, state: "approved" }, { orderBy: [{ column: "createdAt" }] }) : [];
    const all = [...approved, ...mine];
    // The batch of three that holds the first one still waiting: the batches before it are all decided, so the ones
    // counted as «more» do show once the owner decides these (a card of three approved ones with two more hidden had
    // nothing left to press).
    const start = mine.length ? Math.floor(approved.length / BEHAVIOURS_PER_CARD) * BEHAVIOURS_PER_CARD : 0;
    const shown = all.slice(start, start + BEHAVIOURS_PER_CARD);
    const [wh] = await r.find("whatHappens", { projectId: p.id, taskKey: t.key }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
    cards.push({
      kind: "antes",
      id: `a-${t.id}`,
      project: p.slug,
      project_title: p.title,
      key: t.key,
      title: t.title,
      behaviours: shown.map((b) => ({ id: b.id, text: b.text, state: b.state as "proposed" | "approved" })),
      more: all.length - start - shown.length,
      what_happens: wh ? (whatHappensView(wh) as never) : null,
      round: round ? (roundView(round, await r.find("sketches", { roundId: round.id })) as never) : null,
    });
  }

  // «Deshacer»: releases published in the last day, while the way back is known.
  for (const p of projects) {
    const [e] = await r.find("events", { projectId: p.id, type: "release.merged" }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
    if (!e || now.getTime() - e.createdAt.getTime() > DESHACER_WINDOW_MS) continue;
    const pl = e.payload as { migrations?: unknown; migration_files?: unknown };
    const n = (Array.isArray(pl.migrations) ? pl.migrations.length : 0) + (Array.isArray(pl.migration_files) ? pl.migration_files.length : 0);
    cards.push({ kind: "deshacer", id: `u-${e.id}`, project: p.slug, project_title: p.title, at: e.createdAt.toISOString(), undo: await undoFacts(db, p, n) });
  }

  return {
    screen: await readScreen(db),
    now: now.toISOString(),
    stopped: { paused: settings.companyPaused, since: settings.companyPausedAt?.toISOString() ?? null },
    plan: { five_hour_pct: plan.five_hour_pct, seven_day_pct: plan.seven_day_pct, resets_at: plan.resets_at, state: plan.state },
    watch: {
      checked_at: pass?.at.toISOString() ?? null,
      nobody: (pass?.nobody ?? []).map((n) => ({ project: byId.get(n.projectId)?.title ?? "", title: n.title, who: n.agent ? (agentNames.get(n.agent) ?? null) : null })),
    },
    cards,
    elsewhere,
  };
}

const keyOf = (d: Decision): string | null => d.links.find((l) => l.kind === "ticket")?.ref ?? d.ref ?? null;

/** What says whether a release can be undone: its data changes, and the production service's way back (Despliegue). */
export async function undoFacts(db: Db, p: Project, dataChanges: number): Promise<UndoFacts> {
  const row = await readerOf(db).get("camino", { projectId: p.id });
  const env = prodEnvOf({ envs: effectiveConfig(p.settings, row?.config ?? {}, null).envs }, p.settings.release ?? null);
  return { data_changes: dataChanges, service: env?.server.provider ?? null, manual_rollback: !!env?.server.manual?.rollback, env: env?.id ?? null };
}

/** The card a delete confirmation is for: a waiting delivery that deletes data. Null when it is not one. */
export async function deletingCard(db: Db, id: string, now = new Date()): Promise<{ title: string } | null> {
  const d = (await decisionsRead(db, now)).find((x) => x.id === id && x.state === null);
  const p = d?.project ? await readerOf(db).get("projects", { slug: d.project }) : undefined;
  const key = d ? keyOf(d) : null;
  const t = p && key ? await readerOf(db).get("tasks", { projectId: p.id, key }) : undefined;
  if (!t || !p) return null;
  const c = await classifyTask(db, p, t);
  return c.fixed.some((k) => isFixed(k) && k === "deleting_data") ? { title: t.title } : null;
}
