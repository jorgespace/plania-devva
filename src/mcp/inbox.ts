import type { Project } from "../db/schema.js";
import { describeStale } from "../jobs/machine/infer.js";
import { readerOf } from "../store/port.js";
import { gt } from "../store/types.js";
import { delegatedForInbox, type DelegatedReviewItem } from "./delegate.js";
import { openHumanActions } from "./blockers.js";
import { releasePending, releasePlan, releaseUnknown } from "./release-plan.js";
import { delegationChores } from "./delegation.js";
import { iso, type Q } from "./tx.js";
import { defineWords, say } from "../words.js";

// PLA-I2-10: the inbox lines Plania writes itself, in the install's language; the Spanish is unchanged.
export const INBOX_WORDS = defineWords({
  es: {
    stale: (why: string) => `obsoleto: ${why}`,
    noReason: "sin motivo guardado",
    noOwner: "sin dueño: nadie lo declaró y no se sabe de quién es",
    release: (n: number, env: string, noGithub: boolean) => `${n} ${n === 1 ? "ticket listo" : "tickets listos"} para ${env}${noGithub ? "; sin datos de GitHub" : ""}`,
    leaseLapsed: "el turno venció y nadie lo renovó",
    leaseHint: "reclamar de nuevo o soltar el trabajo",
  },
  en: {
    stale: (why: string) => `stale: ${why}`,
    noReason: "no reason stored",
    noOwner: "no owner: nobody declared it and nobody knows whose it is",
    release: (n: number, env: string, noGithub: boolean) => `${n} ${n === 1 ? "ticket ready" : "tickets ready"} for ${env}${noGithub ? "; no GitHub data" : ""}`,
    leaseLapsed: "the lease ran out and nobody renewed it",
    leaseHint: "claim it again or let the work go",
  },
});

// The owner's inbox (R-28): everything waiting on him, in one list, oldest first within each kind:
// open questions, human actions a ticket is blocked on, and what agents left running on the machine
// that nobody claims (orphan) or that is stale for a day. Released tickets are not his: agents
// close them. Logged Won't do and reopen moves sit in `delegated`, not in this list.
// 2.10: three tones. decisiones (questions) and pasos (human actions, releases) are what count;
// limpieza (footprints) is a chore, counted apart in `chores`.

// How long something on the machine has to sit orphan or stale before it asks for the owner.
export const FOOTPRINT_INBOX_AFTER_MS = 24 * 3600_000;
// The pseudo-project the machine's items without a project (Plania's repo, nobody's) are listed under in "all".
export const MACHINE_INBOX_PROJECT = "machine";

export type InboxGroup = "decisiones" | "pasos" | "limpieza";
export type InboxKind = "question" | "human_action" | "release" | "footprint" | "lease" | "assign" | "delivery" | "start_failed";
export const GROUP_OF: Record<InboxKind, InboxGroup> = {
  question: "decisiones",
  human_action: "pasos",
  release: "pasos",
  footprint: "limpieza",
  lease: "limpieza",
  assign: "limpieza",
  // PLA-I82-22: get_inbox only (src/mcp/inbox-turns.ts).
  delivery: "pasos",
  start_failed: "pasos",
};

// A past lease stays in limpieza for a day, or until someone claims the ticket again.
const LEASE_LIMPIEZA_MS = 24 * 3600_000;

export type InboxItem = {
  id: string;
  kind: InboxKind;
  group: InboxGroup;
  project: string;
  key: string | null;
  task_kind: string | null;
  parent_key: string | null;
  title: string | null;
  why: string;
  options?: string[];
  blocks?: string[];
  urgency?: string | null;
  human_only?: boolean;
  action?: string;
  target?: Record<string, unknown>;
  waiting_since: string;
  wait_s: number;
  evidence: { last_pass: { kind: string; cite: string; at: string } | null; open_checks: number } | null;
  pr_url: string | null;
  action_hint: string;
};

const waitSeconds = (since: Date) => Math.max(0, Math.round((Date.now() - since.getTime()) / 1000));

async function evidenceOf(db: Q, taskId: string | null) {
  if (!taskId) return null;
  const r = readerOf(db);
  const [last] = await r.find("results", { taskId, verdict: "pass" }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  const open = await r.count("checks", { taskId, done: false, waivedAt: null, waitingPhotosAt: null });
  return { last_pass: last ? { kind: last.kind, cite: last.cite, at: iso(last.createdAt) } : null, open_checks: open };
}

async function parentKeyOf(db: Q, parentId: string | null): Promise<string | null> {
  if (!parentId) return null;
  const p = await readerOf(db).get("tasks", { id: parentId });
  return p?.key ?? null;
}

// Orphan and stale rows older than a day, for one project or (null) for those without one.
async function footprintItems(db: Q, projectId: string | null, project: string, now = new Date()): Promise<InboxItem[]> {
  const r = readerOf(db);
  const rows = await r.find("footprints", { releasedAt: null, state: ["orphan", "stale"], projectId: projectId || null });
  // The ticket behind each row, when it has one that is still there.
  const taskIds = [...new Set(rows.flatMap((f) => (f.taskId ? [f.taskId] : [])))];
  const taskOf = new Map(taskIds.length ? (await r.find("tasks", { id: taskIds })).map((t) => [t.id, t]) : []);
  const items: InboxItem[] = [];
  for (const f of rows) {
    const t = f.taskId ? taskOf.get(f.taskId) : undefined;
    const key = t?.key ?? null;
    const kind = t?.kind ?? null;
    // An orphan waits from the first sighting; a stale row from the moment its reason started to hold.
    const stale = typeof f.details.stale_since === "string" ? new Date(f.details.stale_since) : null;
    const since = f.state === "stale" && stale && !Number.isNaN(stale.getTime()) ? stale : (f.firstSeenAt ?? f.declaredAt ?? f.createdAt);
    if (now.getTime() - since.getTime() < FOOTPRINT_INBOX_AFTER_MS) continue;
    items.push({
      id: f.id,
      kind: "footprint",
      group: "limpieza",
      project,
      key,
      task_kind: kind,
      parent_key: null,
      title: `${f.kind} ${f.locator}`,
      why: f.state === "stale" ? say(INBOX_WORDS).stale(describeStale(f.details, now) ?? say(INBOX_WORDS).noReason) : say(INBOX_WORDS).noOwner,
      target: { kind: f.kind, locator: f.locator, teardown: f.teardown, state: f.state },
      waiting_since: iso(since),
      wait_s: waitSeconds(since),
      evidence: null,
      pr_url: null,
      action_hint: f.teardown || "release_footprint once it is gone, or register_footprint to claim it",
    });
  }
  return items.sort((a, b) => b.wait_s - a.wait_s);
}

export async function inboxFor(db: Q, p: Project): Promise<InboxItem[]> {
  const items: InboxItem[] = [];
  const r = readerOf(db);
  // Open questions are unanswered. Migration 0030 already closed the pre-2.17 letter rows.
  const asked = await r.find("questions", { projectId: p.id, answeredAt: null }, { orderBy: [{ column: "askedAt" }] });
  const askedOn = new Map(asked.length ? (await r.find("tasks", { id: [...new Set(asked.map((q) => q.taskId))] })).map((t) => [t.id, t]) : []);
  for (const q of asked) {
    const t = askedOn.get(q.taskId);
    if (!t) continue;
    items.push({
      id: q.id,
      kind: "question",
      group: "decisiones",
      project: p.slug,
      key: t.key,
      task_kind: t.kind,
      parent_key: await parentKeyOf(db, t.parentId),
      title: t.title,
      why: q.question,
      options: q.options,
      blocks: q.blocks,
      urgency: q.urgency,
      human_only: q.humanOnly,
      waiting_since: iso(q.askedAt),
      wait_s: waitSeconds(q.askedAt),
      evidence: await evidenceOf(db, t.id),
      pr_url: t.prUrl,
      action_hint: "answer",
    });
  }
  for (const { b, t } of await openHumanActions(db, p.id)) {
    const spec = b.spec as { assignee: string; text: string; source?: string; field?: string };
    items.push({
      id: b.id,
      kind: "human_action",
      group: "pasos",
      project: p.slug,
      key: t.key,
      task_kind: t.kind,
      parent_key: await parentKeyOf(db, t.parentId),
      title: t.title,
      why: spec.text,
      action: spec.assignee,
      ...(spec.source === "parsed" ? { target: { source: "parsed", field: spec.field } } : {}),
      waiting_since: iso(b.createdAt),
      wait_s: waitSeconds(b.createdAt),
      evidence: await evidenceOf(db, t.id),
      pr_url: t.prUrl,
      action_hint: "mark done",
    });
  }
  // 2.10: the release, one step per project once `from` is ahead with merged tickets on it.
  const plan = await releasePlan(db, p);
  // PLA-03: with no GitHub data the step still shows, saying so, instead of disappearing.
  if (releasePending(plan) || releaseUnknown(plan)) {
    const n = plan.tickets.length;
    const since = await releaseWaitingSince(db, p.id, plan.tickets.map((t) => t.key));
    items.push({
      id: `release:${p.slug}`,
      kind: "release",
      group: "pasos",
      project: p.slug,
      key: null,
      task_kind: null,
      parent_key: null,
      title: `${plan.from.branch} → ${plan.into.branch}`,
      why: say(INBOX_WORDS).release(n, plan.env, plan.ahead === null),
      action: "release",
      target: plan as unknown as Record<string, unknown>,
      waiting_since: iso(since),
      wait_s: waitSeconds(since),
      evidence: { last_pass: null, open_checks: plan.open_checks },
      pr_url: null,
      action_hint: plan.command,
    });
  }
  items.push(...(await footprintItems(db, p.id, p.slug)));
  items.push(...(await leaseItems(db, p.id, p.slug)));
  items.push(...(await delegationChores(db, p.id, p.slug)));
  return items;
}

async function leaseItems(db: Q, projectId: string, project: string, now = new Date()): Promise<InboxItem[]> {
  const r = readerOf(db);
  const since = new Date(now.getTime() - LEASE_LIMPIEZA_MS);
  // Tasks in id order and each task's newest lapse first, sorted by the store: the order the one row per
  // task is taken from.
  const lapsed = (
    await r.find("events", { projectId, type: "claim.limpieza", createdAt: gt(since) }, { orderBy: [{ column: "taskId" }, { column: "id", desc: true }] })
  ).filter((e) => e.taskId !== null);
  const taskIds = [...new Set(lapsed.map((e) => e.taskId!))];
  const taskOf = new Map(taskIds.length ? (await r.find("tasks", { id: taskIds })).map((t) => [t.id, t]) : []);
  // A lapse stops counting once someone claims the ticket again after it.
  const lastClaim = new Map<string, number>();
  for (const e of taskIds.length ? await r.find("events", { taskId: taskIds, type: "claim.acquired" }) : []) {
    if (e.id > (lastClaim.get(e.taskId!) ?? -Infinity)) lastClaim.set(e.taskId!, e.id);
  }
  const items: InboxItem[] = [];
  const seen = new Set<string>();
  for (const e of lapsed) {
    const t = taskOf.get(e.taskId!);
    if (!t || (lastClaim.get(t.id) ?? -Infinity) > e.id || seen.has(t.id)) continue;
    seen.add(t.id);
    const at = e.createdAt;
    items.push({
      id: String(e.id),
      kind: "lease",
      group: "limpieza",
      project,
      key: e.taskKey,
      task_kind: t.kind,
      parent_key: await parentKeyOf(db, t.parentId),
      title: t.title,
      why: say(INBOX_WORDS).leaseLapsed,
      waiting_since: iso(at),
      wait_s: waitSeconds(at),
      evidence: null,
      pr_url: t.prUrl,
      action_hint: say(INBOX_WORDS).leaseHint,
    });
  }
  return items;
}

// The release waits since its oldest ticket reached Merged.
async function releaseWaitingSince(db: Q, projectId: string, keys: string[]): Promise<Date> {
  const moved = (await readerOf(db).find("tasks", { projectId, key: keys })).flatMap((t) => (t.statusChangedAt ? [t.statusChangedAt.getTime()] : []));
  return moved.length ? new Date(Math.min(...moved)) : new Date();
}

// project: a slug, or "all" for every project.
export async function inbox(db: Q, which: Project | "all") {
  const list = which === "all" ? await readerOf(db).find("projects", undefined, { orderBy: [{ column: "slug" }] }) : [which];
  const items = (await Promise.all(list.map((p) => inboxFor(db, p)))).flat();
  if (which === "all") items.push(...(await footprintItems(db, null, MACHINE_INBOX_PROJECT)));
  const counts: Record<string, number> = {};
  const groups: Record<InboxGroup, number> = { decisiones: 0, pasos: 0, limpieza: 0 };
  for (const i of items) {
    groups[i.group] += 1;
    if (i.group !== "limpieza") counts[i.project] = (counts[i.project] ?? 0) + 1;
  }
  return {
    items,
    count: groups.decisiones + groups.pasos,
    by_project: counts,
    groups,
    chores: groups.limpieza,
    delegated: await delegatedForInbox(db, list),
  };
}

export type { DelegatedReviewItem };

export async function projectsBySlugs(db: Q, slugs: string[]) {
  return readerOf(db).find("projects", { slug: slugs });
}
