// PLA-301: «Empezar», the owner's go on an initiative that has not started (src/state/started.ts). A step of such an
// initiative is the owner's turn (src/state/turn.ts plan_not_started) and the screen offers this button on it; pressing
// it makes the initiative Active, so the loop wants its Ready steps on its next pass (nudged by the write).
//   POST /api/company/projects/:slug/iniciativas/:key/empezar
import type { Db } from "../db/client.js";
import { findProject } from "../mcp/queries.js";
import { webCtx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { parentsOf } from "../state/started.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";

export const EMPEZAR_WORDS = defineWords({
  es: {
    notFound: "No encontré esa iniciativa.",
    started: "Esa iniciativa ya empezó.",
    onHold: "Esa iniciativa está aplazada: reanúdala primero.",
    closed: "Esa iniciativa ya está cerrada.",
    note: "Le diste el arranque desde la pantalla.",
  },
  en: {
    notFound: "That initiative was not found.",
    started: "That initiative has already started.",
    onHold: "That initiative is on hold: resume it first.",
    closed: "That initiative is already closed.",
    note: "You gave it the go from the screen.",
  },
});

type Refusal = { error: string; status: 404 | 409; hint: string };

export async function empezarIniciativa(db: Db, slug: string, key: string): Promise<{ key: string; status: string } | Refusal> {
  const w = say(EMPEZAR_WORDS);
  const p = await findProject(db, slug);
  const t = await readerOf(db).get("tasks", { projectId: p.id, key, kind: "initiative" });
  if (!t) return { error: "NOT_FOUND", status: 404, hint: w.notFound };
  if (t.status === ST.done || t.status === ST.wontDo) return { error: "INITIATIVE_CLOSED", status: 409, hint: w.closed };
  if (t.status === ST.onHold) return { error: "INITIATIVE_ON_HOLD", status: 409, hint: w.onHold };
  if ((await parentsOf(db, [t.id])).get(t.id)?.started) return { error: "ALREADY_STARTED", status: 409, hint: w.started };
  const out = await setTask(db, { project: slug, key, status: ST.active, note: w.note, version: t.version } as never, { ...webCtx, tool: "company.empezar" });
  return { key, status: out.task?.status ?? ST.active };
}
