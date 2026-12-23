// PLA-I88-21: an idea that became a ticket or an initiative is hidden on the screen (the row shows what it became)
// and its discard is refused (IDEA_PROMOTED). So when what it became is dropped as Won't do, the idea is dropped
// with it: the owner's (or the delegated agent's) closing is the go. An idea planned as «extend» added tickets to an
// initiative that stays open; it is dropped once every ticket its brief plan result lists is Won't do. Done never
// cascades: a built idea is not dropped.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { ST } from "../state/status.js";
import { readerOf, uowOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { SYSTEM_ACTOR, writeTx, type Emit, type Q } from "./tx.js";

export const IDEA_CASCADE_WORDS = defineWords({
  es: { dropped: (key: string) => `Se descartó porque se descartó lo que llegó a ser (${key}).` },
  en: { dropped: (key: string) => `Dropped because what it became (${key}) was dropped.` },
});

/** The Open ideas an «extend» brief plan made tickets for, when every one of those tickets is now Won't do. */
async function extendIdeasDone(tx: Q, p: Project, closed: Pick<Task, "key">): Promise<string[]> {
  const store = readerOf(tx);
  const rows = await store.find("briefPlanRequests");
  const lists = new Map<string, string[]>();
  for (const r of rows)
    for (const t of r.targets)
      if (t.slug === p.slug)
        for (const res of t.results)
          if (res.status === "created" && res.shape === "extend" && res.idea_key && res.ticket_keys?.includes(closed.key)) lists.set(res.idea_key, res.ticket_keys);
  const out: string[] = [];
  for (const [idea, keys] of lists) {
    const st = await store.find("tasks", { projectId: p.id, key: keys });
    if (st.length === keys.length && st.every((x) => x.status === ST.wontDo)) out.push(idea);
  }
  return out;
}

/** Drops the Open ideas whose promoted_to is the task just dropped, and «extend» ideas whose tickets are all dropped. */
export async function dropIdeasOfDropped(tx: Q, emit: Emit, p: Project, closed: Pick<Task, "key" | "kind">): Promise<string[]> {
  const extend = closed.kind === "ticket" ? await extendIdeasDone(tx, p, closed) : [];
  const uow = uowOf(tx);
  const open = (await uow.find("tasks", { projectId: p.id, kind: "idea", status: ST.open })).filter((t) => t.promotedTo === closed.key || extend.includes(t.key));
  const dropped: Task[] = [];
  for (const t of open) {
    dropped.push(...(await uow.update("tasks", { id: t.id }, { status: ST.wontDo, resolvedAt: uow.now, statusChangedAt: uow.now, version: t.version + 1, updatedAt: uow.now })));
  }
  const reason = say(IDEA_CASCADE_WORDS).dropped(closed.key);
  for (const idea of dropped) {
    await emit("task.status", idea, { from: ST.open, to: ST.wontDo, reason, dropped_with: closed.key }, SYSTEM_ACTOR);
    await emit("note", idea, { text: reason }, SYSTEM_ACTOR);
  }
  return dropped.map((d) => d.key);
}

/**
 * PLA-I88-22, on every heartbeat: the same drop for ideas whose result was dropped before PLA-I88-21 went live (or by
 * a path that skipped set_task). Per dropped target, one writeTx through dropIdeasOfDropped: an Open idea promoted to a
 * Won't do task, and an «extend» idea whose brief plan tickets are all Won't do. A second pass finds nothing.
 */
export async function sweepIdeasOfDropped(db: Db): Promise<string[]> {
  const store = readerOf(db);
  const openIdeas = await store.find("tasks", { kind: "idea", status: ST.open });
  const promotedTo = new Set(openIdeas.filter((t) => t.promotedTo).map((t) => `${t.projectId}:${t.promotedTo}`));
  const targets = new Map<string, Pick<Task, "projectId" | "key" | "kind">>();
  if (promotedTo.size) {
    for (const t of await store.find("tasks", { status: ST.wontDo })) if (promotedTo.has(`${t.projectId}:${t.key}`)) targets.set(`${t.projectId}:${t.key}`, t);
  }

  // «extend» ideas: the last of their listed tickets stands for them (dropIdeasOfDropped checks they are all dropped).
  const plans = await store.find("briefPlanRequests");
  const bySlug = new Map<string, { idea: string; ticket: string }[]>();
  for (const r of plans)
    for (const t of r.targets)
      for (const res of t.results)
        if (res.status === "created" && res.shape === "extend" && res.idea_key && res.ticket_keys?.length)
          bySlug.set(t.slug, [...(bySlug.get(t.slug) ?? []), { idea: res.idea_key, ticket: res.ticket_keys.at(-1)! }]);
  for (const [slug, list] of bySlug) {
    const p = await store.get("projects", { slug });
    if (!p) continue;
    const openKeys = new Set(openIdeas.filter((t) => t.projectId === p.id).map((t) => t.key));
    for (const x of list) if (openKeys.has(x.idea)) targets.set(`${p.id}:${x.ticket}`, { projectId: p.id, key: x.ticket, kind: "ticket" });
  }

  const out: string[] = [];
  for (const t of targets.values()) {
    try {
      const p = await store.get("projects", { id: t.projectId });
      if (!p) continue;
      const dropped = await writeTx(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "jobs.heartbeat" }, (tx, emit) => dropIdeasOfDropped(tx, emit, p, { key: t.key, kind: t.kind }));
      out.push(...dropped);
    } catch (e) {
      console.log(`[jobs] heartbeat: dropped ideas of ${t.key} failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  return out;
}
