// PLA-I86-11 (fork PLA-I3-17): what the owner's new screen reads (GET /api/screen, docs/screen.md): the header's facts and
// the cards of Te toca. Facts only: the words are ui/src/lib/pantalla.ts. Every card comes from a record an existing route
// already acts on:
//   antes     a ticket's open sketch round (keep one)
//             and its latest «Qué va a pasar» record
//   listo     a finished delivery waiting for Aceptar (POST /api/company/decisions/:id), not one of the fixed kinds
//   siempre   a delivery of a fixed kind (payments, deleting data, sign-in, releases; src/asking/kinds.ts)
//   publicar  a release waiting (Publicar opens Compañía's own Publicar sheet), with its data changes and undo facts
//   deshacer  a release published in the last day that can be undone (the way back lives in Despliegue)
//   pregunta  any other question that waits for the owner
// «Pensarlo mejor»'s own card (PLA-I86-5) is not here yet: until it lands its question is a plain «pregunta».
// Decisions of other kinds (a PO's plan or proposal, a step of his, a lesson) stay in Compañía: `elsewhere` counts them.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { decisionsRead, type Decision } from "../api/company-decisions.js";
import { markAlone } from "../api/auto-accept.js";
import { classifyTask } from "../asking/facts.js";
import { isFixed } from "../asking/levels.js";
import type { Classification } from "../asking/kinds.js";
import { prodEnvOf } from "../camino/prod.js";
import { effectiveConfig } from "../camino/config.js";
import { lastTurnPass } from "../jobs/turns.js";
import { lastReading, loadSettings, planView } from "../runner/limits.js";
import { roundView } from "../sketches/round.js";
import { whatHappensView } from "../sketches/what-happens.js";
import { migrationEntries } from "../mcp/release-ship.js";
import { CLOSED } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { gt } from "../store/types.js";
import { type CardFacts, type UndoFacts } from "../../ui/src/lib/pantalla.js";
import type { FixedKindWord } from "../../ui/src/lib/pantalla-words.js";
import { readScreen } from "./setting.js";

export const DESHACER_WINDOW_MS = 24 * 3_600_000;
const ACCEPT = ["fusionar", "aceptar"];

export type ScreenCard = CardFacts;

export async function screenRead(db: Db, now = new Date()) {
  const r = readerOf(db);
  const settings = await loadSettings(db);
  const all = await r.find("projects", {}, { orderBy: [{ column: "slug" }] });
  const bySlug = new Map(all.map((p) => [p.slug, p]));
  const byId = new Map(all.map((p) => [p.id, p]));
  const plan = planView(await lastReading(db), settings.planGuardPct, now, settings.guardOverride);
  const pass = lastTurnPass();
  const slugs = [...new Set((pass?.nobody ?? []).map((n) => n.agent).filter((x): x is string => !!x))];
  const agentNames = new Map(slugs.length ? (await r.find("agents", { slug: slugs })).map((a) => [a.slug, a.name]) : []);

  const cards: ScreenCard[] = [];
  let elsewhere = 0;
  const decisions = await decisionsRead(db, now);
  // PLA-303: a delivery that goes into the test copy by itself is no card here (it has no actions left).
  await markAlone(db, decisions, { projects: all, companyPaused: settings.companyPaused });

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
      const fixed = deliveryFixed(await classifyTask(db, p, t));
      // PLA-270: the step's test counts travel with its card, as on Compañía's.
      const tests = d.evidence && (d.evidence.pass != null || d.evidence.fail != null) ? { pass: d.evidence.pass, fail: d.evidence.fail } : null;
      const card = { id: d.id, ...base, key, title: t.title, actions: d.actions, branch: t.branch, tests };
      cards.push(fixed.length ? { kind: "siempre", ...card, fixed } : { kind: "listo", ...card, preview_url: d.preview_url });
      continue;
    }
    // PLA-I87-22: a plan for a request that waits for «Empezar» is a card in «Antes de empezar»; a leg plan (Después)
    // stays on Compañía.
    if (d.kind === "plan" && d.plan && d.actions.includes("empezar") && d.actions.includes("cancelar")) {
      cards.push({ kind: "plan", id: d.id, ...base, key: d.plan.order, title: d.title, understood: d.plan.understood ?? "", steps: d.plan.steps.map((x) => ({ title: x.title, done_when: x.done_when })), cost: d.plan.cost ?? "" });
      continue;
    }
    if (d.kind === "question" && d.actions.length) {
      const qid = d.id.replace(/^q-/, "");
      const q = /^[0-9a-f-]{36}$/.test(qid) ? await r.get("questions", { id: qid }) : undefined;
      cards.push({ kind: "pregunta", id: d.id, ...base, key: d.ref ?? "", question: q?.question ?? d.title, options: d.options?.map((o) => ({ n: o.n, label: o.label })) ?? [] });
      continue;
    }
    elsewhere += 1;
  }

  // «Antes de empezar»: open tickets with an open sketch round.
  const rounds = await r.find("sketchRounds", { status: "open" }, { orderBy: [{ column: "createdAt", desc: true }] });
  const taskIds = [...new Set(rounds.map((x) => x.taskId))];
  const open = taskIds.length ? (await r.find("tasks", { id: taskIds })).filter((t) => !(CLOSED as readonly string[]).includes(t.status)) : [];
  const openById = new Map(open.map((t) => [t.id, t]));
  for (const taskId of taskIds) {
    const t = openById.get(taskId);
    const p = t ? byId.get(t.projectId) : undefined;
    if (!t || !p) continue;
    const round = rounds.find((x) => x.taskId === taskId) ?? null;
    if (!round) continue;
    const [wh] = await r.find("whatHappens", { projectId: p.id, taskKey: t.key }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
    cards.push({
      kind: "antes",
      id: `a-${t.id}`,
      project: p.slug,
      project_title: p.title,
      key: t.key,
      title: t.title,
      what_happens: wh ? (whatHappensView(wh) as never) : null,
      round: roundView(round, await r.find("sketches", { roundId: round.id })) as never,
    });
  }

  // «Deshacer»: the last release of each project, when it was published in the last day.
  const merged = await r.find("events", { type: "release.merged", createdAt: gt(new Date(now.getTime() - DESHACER_WINDOW_MS)) }, { orderBy: [{ column: "projectId" }, { column: "id", desc: true }] });
  for (const [i, e] of merged.entries()) {
    const p = byId.get(e.projectId);
    if (!p || merged[i - 1]?.projectId === e.projectId) continue;
    const pl = (e.payload ?? {}) as { migrations?: unknown; migration_files?: unknown };
    // PLA-331: a migration is counted once, not as its tag and again as its file.
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const n = migrationEntries(strs(pl.migrations), strs(pl.migration_files)).length;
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
    // Each project's mark and colour, as on Inicio (the cards show the logo, never a slug).
    projects: all.map((p) => ({ slug: p.slug, title: p.title })),
    cards,
    elsewhere,
  };
}

export type ScreenReadOut = Awaited<ReturnType<typeof screenRead>>;

/**
 * PLA-271 (guided test): the fixed kinds a delivery card names. Aceptar on a delivery takes it into the test copy, never
 * to the people who use the app (Publicar does that, on its own card), so «releases» stays only when the change touches
 * a deploy, workflow or release file. Counted from the work type (an owner's «Hacerlo ya» request is ops) or from words
 * in the title, it called a delivery a publish. The landing rules (src/asking) still read the whole classification.
 */
export function deliveryFixed(c: Classification): FixedKindWord[] {
  return (c.fixed as FixedKindWord[]).filter((k) => k !== "releases" || c.reasons.some((r) => r.startsWith("releases:file:")));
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
  const r = readerOf(db);
  const p = d?.project ? await r.get("projects", { slug: d.project }) : undefined;
  const key = d ? keyOf(d) : null;
  const t = p && key ? await r.get("tasks", { projectId: p.id, key }) : undefined;
  if (!t || !p) return null;
  const c = await classifyTask(db, p, t);
  return c.fixed.some((k) => isFixed(k) && k === "deleting_data") ? { title: t.title } : null;
}
