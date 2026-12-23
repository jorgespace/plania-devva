// PLA-I82-22 (guided test 4): a delivery waited 45 minutes for the owner's visto bueno and a step that could not start
// had a card on the Panel, but get_inbox listed neither: an observer reading the MCP inbox thought nothing waited.
// get_inbox (and the bot's inbox) add two kinds, both pasos:
//   delivery      a delivery the screen's Te toca offers the owner (its deliverable or PR rows still open), read from
//                 the same function the screen uses, so the two lists cannot disagree.
//   start_failed  a step whose newest run could not start (its turn is «failed», the Panel's «No pudo arrancar» card).
// Kept out of inbox() itself: the push job, the dashboard and Te toca read that list and have their own delivery cards.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import { projectEtapas } from "../api/etapa.js";
import { decisionsRead, type Decision } from "../api/company-decisions.js";
import { markAlone } from "../api/auto-accept.js";
import { inbox, type InboxGroup, type InboxItem } from "./inbox.js";
import { iso } from "./tx.js";
import { defineWords, say } from "../words.js";

export const INBOX_TURN_WORDS = defineWords({
  es: {
    delivery: "Entregada: espera tu visto bueno.",
    // PLA-I101-5: a held delivery says why it stopped, as its card does.
    held: (why: string) => `Entregada y detenida: ${why}`,
    deliveryHint: "aceptar o pedir cambios en Te toca",
    couldNotStart: "No pudo arrancar: el Panel dice qué falta.",
    couldNotStartHint: "ver la tarjeta del paso en el Panel y volver a intentar",
  },
  en: {
    delivery: "Delivered: waits for your go-ahead.",
    held: (why: string) => `Delivered and held: ${why}`,
    deliveryHint: "accept it or ask for changes in Te toca",
    couldNotStart: "Could not start: the Panel says what is missing.",
    couldNotStartHint: "see the step's card on the Panel and try again",
  },
});

const waitS = (since: Date, now: Date) => Math.max(0, Math.round((now.getTime() - since.getTime()) / 1000));

/** PLA-I101-5: the reason a delivery stopped (its own hold, or why it did not go in by itself), else the generic line. */
function heldWhy(d: Decision): string {
  const w = say(INBOX_TURN_WORDS);
  // PLA-359: a fixed-kind hold is said as the owner's question, not as the rule and the code that fired.
  const why = (d.sola && !d.sola.entra ? (d.sola.pregunta?.pregunta ?? d.sola.motivo) : null) ?? d.hold ?? null;
  return why?.trim() ? w.held(`${why.trim().charAt(0).toLowerCase()}${why.trim().slice(1)}`) : w.delivery;
}

/** The open delivery rows of Te toca, one inbox item each. */
export function deliveryItems(rows: Decision[], now = new Date()): InboxItem[] {
  return rows
    .filter((d) => (d.kind === "deliverable" || d.kind === "pr") && !d.state && d.actions.length > 0 && d.project)
    .map((d) => {
      const at = new Date(d.at);
      return {
        id: d.id,
        kind: "delivery" as const,
        group: "pasos" as const,
        project: d.project!,
        key: d.ref,
        task_kind: d.ref ? "ticket" : null,
        parent_key: null,
        title: d.title,
        why: heldWhy(d),
        action: d.kind === "pr" ? "fusionar" : "aceptar",
        waiting_since: iso(at),
        wait_s: waitS(at, now),
        evidence: null,
        pr_url: d.links.find((l) => l.kind === "pr")?.ref ?? null,
        action_hint: say(INBOX_TURN_WORDS).deliveryHint,
      };
    });
}

/** The steps of one project whose newest run could not start. */
export async function startFailedItems(db: Db, p: Project, now = new Date()): Promise<InboxItem[]> {
  const e = await projectEtapas(db, p, now);
  const out: InboxItem[] = [];
  for (const t of e.byTicket.values()) {
    if (t.turn?.turn !== "failed") continue;
    const at = t.arranque?.at ? new Date(t.arranque.at) : now;
    out.push({
      id: `start:${p.slug}:${t.key}`,
      kind: "start_failed",
      group: "pasos",
      project: p.slug,
      key: t.key,
      task_kind: "ticket",
      parent_key: t.parent_key,
      title: t.title,
      why: say(INBOX_TURN_WORDS).couldNotStart,
      target: { summary: t.arranque?.summary ?? t.turn.detail ?? null },
      waiting_since: iso(at),
      wait_s: waitS(at, now),
      evidence: null,
      pr_url: null,
      action_hint: say(INBOX_TURN_WORDS).couldNotStartHint,
    });
  }
  return out;
}

/** get_inbox: inbox() plus the deliveries waiting for the owner and the steps that could not start, recounted. */
export async function inboxWithTurns(db: Db, which: Project | "all", now = new Date()) {
  const base = await inbox(db, which);
  const list = which === "all" ? await readerOf(db).find("projects") : [which];
  const slugs = new Set(list.map((p) => p.slug));
  const rows = await decisionsRead(db, now).catch(() => [] as Decision[]);
  // PLA-I101-5: the same reading Te toca has: what goes in by itself leaves the list, the rest carries its reason.
  await markAlone(db, rows).catch(() => undefined);
  const extra = [...deliveryItems(rows, now).filter((i) => slugs.has(i.project))];
  for (const p of list) extra.push(...(await startFailedItems(db, p, now).catch(() => [])));
  const items = [...base.items, ...extra];
  const groups: Record<InboxGroup, number> = { decisiones: 0, pasos: 0, limpieza: 0 };
  const byProject: Record<string, number> = {};
  for (const i of items) {
    groups[i.group] += 1;
    if (i.group !== "limpieza") byProject[i.project] = (byProject[i.project] ?? 0) + 1;
  }
  return { ...base, items, count: groups.decisiones + groups.pasos, by_project: byProject, groups, chores: groups.limpieza };
}
