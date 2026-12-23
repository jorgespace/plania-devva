// PLA-I107-3: the way out of a stuck step. When a seat ended runs holding a step without moving it (src/state/stalled.ts),
// the loop wakes nobody there and the watchdog's card asked the owner to say what to do in free text; a step whose PO
// could not open a PR was answered «continúa» and nothing moved for twelve hours. Now the step's ficha offers the moves
// that fit and each one is one write: the open questions on the step are answered with what was done, and the step
// moves (src/state/stalled.ts names who could not go on):
//   - taller: the PO could not go on; Taller takes it (owner Taller, code work, Ready);
//   - po: Taller could not go on; it goes back to the PO (owner PO, Ready);
//   - yo: the owner does it himself (owner the CEO seat, Ready): a person's step, so the loop wakes nobody on it;
//   - descartar: the step closes as Won't do, with the reason on record.
// Any of them is a change by the owner, so the no-progress count starts over (src/state/no-progress.ts).
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { findProject, findTask } from "../mcp/queries.js";
import { answerInTx } from "../mcp/questions.js";
import { webCtx, writeTx } from "../mcp/tx.js";
import { setTaskInTx } from "../mcp/writes.js";
import { serviceAgent } from "../runner/events.js";
import { stalledOf } from "../state/stalled.js";
import { ST } from "../state/status.js";
import { uowOf } from "../store/port.js";
import { defineWords, say } from "../words.js";

export const SALIDAS = ["taller", "po", "yo", "descartar"] as const;
export type Salida = (typeof SALIDAS)[number];

export const DESTRABAR_WORDS = defineWords({
  es: {
    answered: {
      taller: "Lo pasé a Taller desde la pantalla.",
      po: "Lo devolví al PO desde la pantalla.",
      yo: "Lo hago yo; nadie del equipo lo toma.",
      descartar: "Lo descarté desde la pantalla.",
    } as Record<Salida, string>,
    reason: "Estaba atorado y lo descarté desde la pantalla.",
    notStuck: "Este paso ya no está atorado: vuelve a cargar la ficha.",
    notHere: "Esa salida no aplica a este paso.",
    noSeat: "Este proyecto no tiene ese puesto.",
    noStep: "No encontré ese paso.",
  },
  en: {
    answered: {
      taller: "Passed to Taller from the screen.",
      po: "Sent back to the PO from the screen.",
      yo: "I'll do it myself; nobody on the team takes it.",
      descartar: "Dropped from the screen.",
    },
    reason: "It was stuck and I dropped it from the screen.",
    notStuck: "This step is not stuck any more: reload it.",
    notHere: "That way out does not apply to this step.",
    noSeat: "This project has no such seat.",
    noStep: "That step was not found.",
  },
});

/** The ways out of a step stuck on a seat of this role: the other seat when there is one, then «yo» and «descartar». */
export function salidasOf(role: string | null): Salida[] {
  return [...(role === "product-owner" ? (["taller"] as const) : role === "taller" ? (["po"] as const) : []), "yo", "descartar"];
}

type Refusal = { error: string; status: 404 | 409; hint: string };

export async function destrabar(db: Db, slug: string, key: string, salida: Salida): Promise<{ moved: true; key: string; salida: Salida; status: string } | Refusal> {
  const w = say(DESTRABAR_WORDS);
  const p: Project = await findProject(db, slug);
  const t = await findTask(db, p.id, key);
  if (!t || t.kind !== "ticket") return { error: "TICKET_NOT_FOUND", status: 404, hint: w.noStep };
  const stalled = await stalledOf(db, t);
  if (!stalled) return { error: "NOT_STUCK", status: 409, hint: w.notStuck };
  if (!salidasOf(stalled.agent.role).includes(salida)) return { error: "SALIDA_NO_APLICA", status: 409, hint: w.notHere };
  const seat = salida === "taller" ? await serviceAgent(db, "taller", p) : salida === "po" ? await serviceAgent(db, "product-owner", p) : null;
  if ((salida === "taller" || salida === "po") && !seat) return { error: "SEAT_NOT_FOUND", status: 409, hint: w.noSeat };
  const ctx = { ...webCtx, tool: "screen.destrabar" };
  const out = await writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const open = await uow.find("questions", { taskId: t.id, answeredAt: null });
    for (const q of open) await answerInTx(tx, emit, p, { question_id: q.id, answer: w.answered[salida] }, ctx);
    const now = await uow.get("tasks", { id: t.id });
    const version = now!.version;
    const back = now!.status === ST.inProgress ? { status: ST.ready } : {};
    const input =
      salida === "descartar"
        ? { status: ST.wontDo, reason: w.reason }
        : salida === "yo"
          ? { ...back, owner_agent: "ceo" }
          : { ...back, owner_agent: seat!.slug, ...(salida === "taller" ? { work_type: "code" } : {}) };
    const r = await setTaskInTx(tx, emit, p, { project: p.slug, key: t.key, version, note: w.answered[salida], ...input } as never, ctx);
    return (r as { status?: string }).status ?? now!.status;
  });
  return { moved: true, key: t.key, salida, status: out };
}
