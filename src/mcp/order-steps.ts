// PLA-270 (guided test): the steps an owner's request was split into, and the requests a step belongs to.
//
// A «Hacerlo ya» request (a ticket with origin owner) is answered by its PO in one of two ways (the order's scope,
// src/api/company-actions.ts): a plan (`propose` kind plan, whose tickets Plania records in the proposal's `created`), or
// Ready tickets for Taller made by hand in the PO's run on the request. Either way the delivery the owner reviews is the
// step's: it carries the photos, the tests and the PR. The request itself has nothing to show.
//
// Read here, a request's steps are:
//   plan     the tickets every plan naming it (proposal.order) created, under the keys they have today (aliases)
//   session  code tickets created by a run that wrote on this request and no other owner's request, after its first
//            write on it (oneRequestSessions); the request's own ticket and other owner requests aside
// Pure reads; the caller decides (src/runner/threads.ts hides the request's Aceptar while a step is open;
// src/mcp/writes.ts closes the request once its steps landed).
import type { Task } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import type { Q } from "./tx.js";
import { CLOSED } from "../state/status.js";

// Sessions that are not an agent's run: the screen and the server's own moves.
const NOT_A_RUN = ["web", "system"];
const CODE = ["code", "bug", "debt"];

const isRequest = (t: Pick<Task, "kind" | "origin">) => t.kind === "ticket" && t.origin === "owner";

// Review fix (PLA-270): the session link is trusted only for a run that wrote on exactly one owner's request (the PO's
// run on it), and only for tickets that run created after it first wrote on that request. A long-lived session that
// touched several requests, or made a ticket before it ever saw the request, links nothing.
// Here: each such session of the project, with its request and when it first wrote on it.
async function oneRequestSessions(q: Q, projectId: string): Promise<Map<string, { orderId: string; since: Date }>> {
  const r = readerOf(q);
  const requests = (await r.find("tasks", { projectId, kind: "ticket", origin: "owner" })).map((t) => t.id);
  const out = new Map<string, { orderId: string; since: Date }>();
  if (!requests.length) return out;
  const several = new Set<string>();
  for (const e of await r.find("events", { projectId, taskId: requests })) {
    const session = e.actor?.session_id;
    if (!session || NOT_A_RUN.includes(session) || !e.taskId) continue;
    const seen = out.get(session);
    if (!seen) out.set(session, { orderId: e.taskId, since: e.createdAt });
    else if (seen.orderId !== e.taskId) several.add(session);
    else if (e.createdAt < seen.since) seen.since = e.createdAt;
  }
  for (const session of several) out.delete(session);
  return out;
}

/** Keys a ticket answers to: its own and its aliases (a step moved under an initiative got a new key). */
async function keysOf(q: Q, projectId: string, taskId: string, key: string): Promise<string[]> {
  const rows = await readerOf(q).find("taskAliases", { projectId, taskId });
  return [key, ...rows.map((r) => r.alias)];
}

async function byKeys(q: Q, projectId: string, keys: string[]): Promise<Task[]> {
  if (!keys.length) return [];
  const r = readerOf(q);
  const direct = await r.find("tasks", { projectId, key: keys });
  const aliases = await r.find("taskAliases", { projectId, alias: keys });
  const moved = aliases.length ? await r.find("tasks", { id: aliases.map((a) => a.taskId) }) : [];
  const all = new Map([...direct, ...moved].map((t) => [t.id, t]));
  return [...all.values()];
}

/** The plan proposals of a project's threads. */
async function planProposals(q: Q, projectId: string) {
  const r = readerOf(q);
  const ids = (await r.find("threads", { projectId })).map((t) => t.id);
  if (!ids.length) return [];
  return (await r.find("threadMessages", { threadId: ids })).flatMap((m) => (m.proposal?.kind === "plan" ? [m.proposal] : []));
}

/** The steps of an owner's request; empty for any other ticket, or a request nobody split. */
export async function orderSteps(q: Q, order: Task): Promise<Task[]> {
  if (!isRequest(order)) return [];
  const orderKeys = await keysOf(q, order.projectId, order.id, order.key);
  const plans = (await planProposals(q, order.projectId)).filter((x) => x.order && orderKeys.includes(x.order));
  const created = plans.flatMap((x) => x.created ?? []);
  const fromPlans = await byKeys(q, order.projectId, created);
  const sessions = await oneRequestSessions(q, order.projectId);
  const r = readerOf(q);
  const ids = new Set<string>();
  if ([...sessions.values()].some((s) => s.orderId === order.id)) {
    for (const e of await r.find("events", { projectId: order.projectId, type: "task.created" })) {
      const s = e.actor?.session_id ? sessions.get(e.actor.session_id) : undefined;
      if (s?.orderId === order.id && e.taskId && e.createdAt >= s.since && !fromPlans.some((t) => t.id === e.taskId)) ids.add(e.taskId);
    }
  }
  const made = ids.size ? await r.find("tasks", { id: [...ids], kind: "ticket" }) : [];
  const fromSession = made.filter((t) => t.origin !== "owner" && CODE.includes(t.workType ?? "code"));
  return [...fromPlans, ...fromSession].filter((t) => t.id !== order.id);
}

/** The owner's requests a ticket is a step of (see orderSteps for what links them). */
export async function ordersOfStep(q: Q, step: Task): Promise<Task[]> {
  if (step.kind !== "ticket" || isRequest(step)) return [];
  const stepKeys = await keysOf(q, step.projectId, step.id, step.key);
  const plans = (await planProposals(q, step.projectId)).filter((x) => x.created?.some((k) => stepKeys.includes(k)));
  const planned = await byKeys(q, step.projectId, [...new Set(plans.map((x) => x.order).filter((k): k is string => !!k))]);
  const r = readerOf(q);
  const ids = new Set<string>();
  if (CODE.includes(step.workType ?? "code")) {
    const born = await r.find("events", { taskId: step.id, type: "task.created" });
    const sessions = born.length ? await oneRequestSessions(q, step.projectId) : new Map<string, never>();
    for (const c of born) {
      const s = c.actor?.session_id ? sessions.get(c.actor.session_id) : undefined;
      if (s && s.orderId !== step.id && s.since <= c.createdAt && !planned.some((t) => t.id === s.orderId)) ids.add(s.orderId);
    }
  }
  const linked = ids.size ? await r.find("tasks", { id: [...ids] }) : [];
  return [...planned, ...linked].filter(isRequest);
}

/** PLA-270: an owner's request with no PR of its own waits on its steps while one is open: it has nothing to accept
 * (src/runner/threads.ts gives its message no actions; src/api/etapa.ts does not call it delivered). */
export async function waitsOnSteps(q: Q, t: Task): Promise<boolean> {
  if (!isRequest(t) || t.prUrl) return false;
  return (await orderSteps(q, t)).some((s) => !(CLOSED as readonly string[]).includes(s.status));
}
