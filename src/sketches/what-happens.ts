// PLA-I3-13: «Qué va a pasar». Work with no screen, and every risky kind of work, gets no sketch: it gets this record
// instead, in plain Spanish: what changes, the worst case, and how to undo it. Data work adds a dry run on a copy of the
// data with counts before and after (dry-run.ts); work on an outside service adds a «conexión de prueba» against its
// twin (twins.ts: no twin exists yet, and the record says so). The record is written by the server from the idea's own
// facts and kind (src/asking/kinds.ts), through the store port, and read by the owner's route.
import type { Db } from "../db/client.js";
import type { Project, Task, WhatHappens } from "../db/schema.js";
import type { Classification } from "../asking/kinds.js";
import type { WorkKind } from "../asking/levels.js";
import { writeTx, type Ctx } from "../mcp/tx.js";
import { readerOf, uowOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { dataDryRun, type DryRun, type DryRunDeps } from "./dry-run.js";
import { serviceNamed, testConnection, twinDirectory, type ServiceCheck, type TwinDirectory } from "./twins.js";

export const WHAT_HAPPENS_WORDS = defineWords({
  es: {
    changes: (title: string) => `Cambia: ${title}.`,
    kindLine: {
      screen: "Cambia algo de lo que se ve, aunque tú pediste verlo sin borradores.",
      behaviour: "No cambia lo que se ve: cambia lo que la app hace por detrás.",
      internal: "No cambia nada de lo que se ve ni de lo que la app hace: cambia cómo está hecha por dentro.",
      research: "No cambia la app: es investigar y decidir.",
      payments: "Toca los pagos.",
      deleting_data: "Toca datos guardados: puede borrar o reescribir filas.",
      sign_in: "Toca cómo se entra a la app.",
      releases: "Toca cómo se publica la app.",
    } as Record<WorkKind, string>,
    worst: {
      screen: "Una pantalla queda rota o confusa para quien la usa.",
      behaviour: "La app hace algo distinto de lo que esperas, sin que se note en la pantalla.",
      internal: "Algo que funcionaba deja de funcionar por dentro.",
      research: "Se decide algo con información incompleta.",
      payments: "Un cobro sale mal: alguien paga de más, de menos o dos veces.",
      deleting_data: "Se pierden o se cambian datos guardados, y no vuelven solos.",
      sign_in: "Alguien no puede entrar, o entra quien no debe.",
      releases: "Se publica algo roto y lo ven tus usuarios.",
    } as Record<WorkKind, string>,
    undo: {
      screen: "Se deshace el cambio y la pantalla vuelve a como estaba.",
      behaviour: "Se deshace el cambio y la app vuelve a hacer lo de antes.",
      internal: "Se deshace el cambio y todo vuelve a como estaba.",
      research: "No hay nada que deshacer: se vuelve a decidir.",
      payments: "Se deshace el cambio, y los cobros que hayan salido mal se devuelven a mano.",
      deleting_data: "Los datos se recuperan desde la copia de seguridad de antes del cambio; por eso primero se ensaya en una copia.",
      sign_in: "Se deshace el cambio y se vuelve a entrar como antes.",
      releases: "Se vuelve a publicar la versión anterior.",
    } as Record<WorkKind, string>,
    alsoFixed: (names: string) => `También toca: ${names}.`,
    fixedNames: { payments: "pagos", deleting_data: "datos guardados", sign_in: "la entrada a la app", releases: "la publicación" } as Record<string, string>,
  },
  en: {
    changes: (title: string) => `What changes: ${title}.`,
    kindLine: {
      screen: "It changes something you see, though you asked to see it without drafts.",
      behaviour: "It does not change what you see: it changes what the app does behind it.",
      internal: "It changes nothing you see or the app does: it changes how it is built inside.",
      research: "It does not change the app: it is research and a decision.",
      payments: "It touches payments.",
      deleting_data: "It touches stored data: it may delete or rewrite rows.",
      sign_in: "It touches how people sign in to the app.",
      releases: "It touches how the app is published.",
    } as Record<WorkKind, string>,
    worst: {
      screen: "A screen ends up broken or confusing for the people who use it.",
      behaviour: "The app does something other than you expect, with nothing on screen to show it.",
      internal: "Something that worked stops working inside.",
      research: "Something is decided on incomplete information.",
      payments: "A charge goes wrong: someone pays too much, too little or twice.",
      deleting_data: "Stored data is lost or changed, and it does not come back by itself.",
      sign_in: "Someone cannot sign in, or someone signs in who should not.",
      releases: "Something broken is published and your users see it.",
    } as Record<WorkKind, string>,
    undo: {
      screen: "The change is undone and the screen goes back to how it was.",
      behaviour: "The change is undone and the app does what it did before.",
      internal: "The change is undone and everything goes back to how it was.",
      research: "There is nothing to undo: the decision is made again.",
      payments: "The change is undone, and the charges that went wrong are refunded by hand.",
      deleting_data: "The data comes back from the backup taken before the change; that is why it is tried on a copy first.",
      sign_in: "The change is undone and signing in works as before.",
      releases: "The previous version is published again.",
    } as Record<WorkKind, string>,
    alsoFixed: (names: string) => `It also touches: ${names}.`,
    fixedNames: { payments: "payments", deleting_data: "stored data", sign_in: "signing in", releases: "publishing" } as Record<string, string>,
  },
});

export type WhatHappensDeps = DryRunDeps & { twins?: TwinDirectory; worktreeOf?: (project: Project, key: string) => string | null };

/** Whether this work needs a dry run on data, and which outside service it names (null: none). */
export function needsOf(task: Pick<Task, "title" | "scope" | "ownerWords">, c: Classification): { data: boolean; service: string | null } {
  return { data: c.fixed.includes("deleting_data"), service: serviceNamed(`${task.title}\n${task.ownerWords ?? ""}\n${task.scope}`) };
}

/** The record's words, from the idea and its kind. Pure. */
export function whatHappensText(task: Pick<Task, "title">, c: Classification): { changes: string; worstCase: string; undo: string } {
  const w = say(WHAT_HAPPENS_WORDS);
  const others = c.fixed.filter((k) => k !== c.kind);
  const changes = [w.changes(task.title.trim()), w.kindLine[c.kind], others.length ? w.alsoFixed(others.map((k) => w.fixedNames[k] ?? k).join(", ")) : ""].filter(Boolean).join(" ");
  const kinds = [c.kind, ...others];
  return { changes, worstCase: kinds.map((k) => w.worst[k]).join(" "), undo: kinds.map((k) => w.undo[k]).join(" ") };
}

/** Writes one «Qué va a pasar» record for the idea, with its dry run and its test connection when they apply. */
export async function makeWhatHappens(db: Db, project: Project, task: Task, c: Classification, ctx: Ctx, deps: WhatHappensDeps = {}): Promise<WhatHappens> {
  const need = needsOf(task, c);
  const text = whatHappensText(task, c);
  const wt = deps.worktreeOf ? deps.worktreeOf(project, task.key) : null;
  const dryRun: DryRun | null = need.data ? await dataDryRun(db, project, wt, deps) : null;
  const serviceCheck: ServiceCheck | null = need.service ? await testConnection(project, need.service, deps.twins ?? twinDirectory()) : null;
  return writeTx(db, project, { ...ctx, tool: "screen.what_happens" }, async (tx, emit) => {
    const row = await uowOf(tx).insert("whatHappens", {
      projectId: project.id,
      taskId: task.id,
      taskKey: task.key,
      kind: c.kind,
      fixed: c.fixed,
      reasons: c.reasons.slice(0, 20),
      changes: text.changes,
      worstCase: text.worstCase,
      undo: text.undo,
      dryRun,
      serviceCheck,
    });
    await emit("idea.what_happens", { id: task.id, key: task.key }, { record: row.id, kind: c.kind, dry_run: dryRun?.status ?? null, twin: serviceCheck ? serviceCheck.twin : null });
    return row;
  });
}

export const whatHappensView = (r: WhatHappens) => ({
  id: r.id,
  key: r.taskKey,
  kind: r.kind,
  fixed: r.fixed,
  changes: r.changes,
  worst_case: r.worstCase,
  undo: r.undo,
  dry_run: r.dryRun ?? null,
  service_check: r.serviceCheck ?? null,
  created_at: r.createdAt.toISOString(),
});

export async function latestWhatHappens(db: Db, projectId: string, key: string): Promise<WhatHappens | null> {
  const [row] = await readerOf(db).find("whatHappens", { projectId, taskKey: key }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  return row ?? null;
}
