// PLA-I107-1: a step whose seat ended runs holding it without moving it, as the step ficha shows it. The loop stops
// waking that seat after NO_PROGRESS_TURNS such runs in a row (src/runner/held-turns.ts has the rules) and the turn
// watchdog raises a card; until then the ficha read «Lista para empezar. Nadie lo trabaja ahora.», the opposite of
// what happened. This read says who tried, how many times, since when and in which role, so the screen can say
// «Atorado» and offer the move that fits (Pasarlo a Taller when the PO cannot go on, Devolverlo al PO when Taller cannot).
import type { Db } from "../db/client.js";
import type { Task } from "../db/schema.js";
import { roleOf } from "../runner/limits.js";
import { NO_PROGRESS_TURNS } from "../runner/loop/model.js";
import { readerOf } from "../store/port.js";
import { noProgressOf } from "./no-progress.js";
import { ST } from "./status.js";

export type Stalled = {
  agent: { slug: string; name: string; role: string | null };
  turns: number;
  since: string | null;
  said: string | null;
};

/** The stall the loop already acts on, or null: only for a Ready or In progress ticket past NO_PROGRESS_TURNS. */
export async function stalledOf(db: Db, t: Pick<Task, "id" | "kind" | "status">): Promise<Stalled | null> {
  if (t.kind !== "ticket" || (t.status !== ST.ready && t.status !== ST.inProgress)) return null;
  const stall = (await noProgressOf(db, [t.id])).get(t.id);
  if (!stall || stall.turns < NO_PROGRESS_TURNS) return null;
  const a = await readerOf(db).get("agents", { id: stall.agentId });
  return {
    agent: { slug: a?.slug ?? stall.agent, name: a?.name ?? stall.agent, role: a ? roleOf(a) : null },
    turns: stall.turns,
    since: stall.since,
    said: stall.said,
  };
}
