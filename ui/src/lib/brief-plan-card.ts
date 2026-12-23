// PLA-I88-17: the brief card once its idea is planned: what the PO made and why, and what the owner can do with it
// (Empezar a construir, Cambiar forma, Deshacer). Pure: words and which buttons show, tested without a browser.
import { defineWords, type Language } from "./i18n.js";
import type { PlanIdeaProgress } from "./brief.js";

export type CardShape = "ticket" | "extend" | "initiative" | "sketch_first";
export type CardLine =
  | { kind: "ticket"; key: string }
  | { kind: "extend"; key: string; name: string; tickets: number }
  | { kind: "initiative"; key: string; tickets: number }
  | { kind: "research"; key: string }
  | { kind: "sketch"; key: string }
  | { kind: "exists"; key: string }
  | { kind: "notNow"; why: string }
  | { kind: "undone" }
  | { kind: "again" };

export const PLAN_CARD_WORDS = defineWords({
  es: {
    line: (l: CardLine): string => {
      switch (l.kind) {
        case "ticket":
          return `Un ticket: ${l.key}`;
        case "extend":
          return `Sumada a ${l.name}: ${l.tickets === 1 ? "1 ticket" : `${l.tickets} tickets`}`;
        case "initiative":
          return `Iniciativa nueva ${l.key}: ${l.tickets === 1 ? "1 ticket" : `${l.tickets} tickets`}`;
        case "research":
          return "Primero investigar: Research la tiene";
        case "sketch":
          return "Primero un boceto: Artist la tiene";
        case "exists":
          return `Ya existe: ${l.key}`;
        case "notNow":
          return l.why ? `Ahora no: ${l.why}` : "Ahora no";
        case "undone":
          return "Deshecha: lo que se había creado quedó cerrado";
        case "again":
          return "El PO la está planeando otra vez con la forma que elegiste";
      }
    },
    why: "Por qué",
    start: "Empezar a construir",
    started: (keys: string) => `Ya empezó: ${keys}`,
    reshape: "Cambiar forma",
    undo: "Deshacer",
    undoConfirm: "Se cierra lo que el PO creó para esta idea. ¿Lo deshago?",
    undoYes: "Sí, deshacer",
    cancel: "Cancelar",
    menu: "Cambiar la forma de esta idea",
    as: { ticket: "Que sea un solo ticket", initiative: "Que sea su propia iniciativa", sketch_first: "Primero un boceto", extend: (name: string) => `Ponerla en ${name}` },
    working: "Un momento…",
    loading: "Buscando iniciativas abiertas…",
    failed: "No se pudo. Inténtalo de nuevo.",
    errors: {
      PLAN_BUSY: "El PO todavía la está planeando. Espera a que termine.",
      NOTHING_TO_START: "No queda nada por empezar en este plan.",
      IDEA_NOT_PLANNED: "Este plan ya se deshizo o se cambió.",
      INITIATIVE_NOT_FOUND: "Esa iniciativa ya no está abierta.",
    } as Record<string, string>,
  },
  en: {
    line: (l: CardLine): string => {
      switch (l.kind) {
        case "ticket":
          return `One ticket: ${l.key}`;
        case "extend":
          return `Added to ${l.name}: ${l.tickets === 1 ? "1 ticket" : `${l.tickets} tickets`}`;
        case "initiative":
          return `New initiative ${l.key}: ${l.tickets === 1 ? "1 ticket" : `${l.tickets} tickets`}`;
        case "research":
          return "Research first: Research has it";
        case "sketch":
          return "Sketch first: Artist has it";
        case "exists":
          return `Already exists: ${l.key}`;
        case "notNow":
          return l.why ? `Not now: ${l.why}` : "Not now";
        case "undone":
          return "Undone: what was made is closed";
        case "again":
          return "The PO is planning it again with the shape you chose";
      }
    },
    why: "Why",
    start: "Start building",
    started: (keys: string) => `Started: ${keys}`,
    reshape: "Change shape",
    undo: "Undo",
    undoConfirm: "This closes what the PO made for this idea. Undo it?",
    undoYes: "Yes, undo",
    cancel: "Cancel",
    menu: "Change this idea's shape",
    as: { ticket: "Make it one ticket", initiative: "Make it its own initiative", sketch_first: "Sketch it first", extend: (name: string) => `Put it in ${name}` },
    working: "One moment…",
    loading: "Looking for open initiatives…",
    failed: "Couldn't do it. Try again.",
    errors: {
      PLAN_BUSY: "The PO is still planning it. Wait until it ends.",
      NOTHING_TO_START: "Nothing is left to start in this plan.",
      IDEA_NOT_PLANNED: "This plan was already undone or changed.",
      INITIATIVE_NOT_FOUND: "That initiative is no longer open.",
    } as Record<string, string>,
  },
});

/** The card's one line for a planned idea, or null while it is still queued, planning or failed (the plan line says those). */
export function cardLine(p: PlanIdeaProgress): CardLine | null {
  const r = p.result;
  if (!r) return p.round > 1 && p.state !== "failed" ? { kind: "again" } : null;
  const n = r.ticket_keys?.length ?? 0;
  if (r.status === "undone") return { kind: "undone" };
  if (r.status === "duplicate") return { kind: "exists", key: r.idea_key ?? r.initiative_key ?? "" };
  if (r.status === "not_now") return { kind: "notNow", why: r.why ?? "" };
  if (r.status !== "created") return null;
  if (r.shape === "ticket" && r.ticket_keys?.[0]) return { kind: "ticket", key: r.ticket_keys[0] };
  if (r.shape === "extend" && r.initiative_key) return { kind: "extend", key: r.initiative_key, name: p.initiative_title ?? r.initiative_key, tickets: n };
  if (r.shape === "research_first" && r.idea_key) return { kind: "research", key: r.idea_key };
  if (r.shape === "sketch_first" && r.idea_key) return { kind: "sketch", key: r.idea_key };
  if (r.initiative_key) return { kind: "initiative", key: r.initiative_key, tickets: n };
  return null;
}

/** The keys the card links to: what the PO made (or the record it pointed at). */
export function cardKeys(p: PlanIdeaProgress): string[] {
  const r = p.result;
  if (!r || r.status === "undone" || r.status === "replaced") return [];
  if (r.status === "duplicate") return [r.idea_key ?? r.initiative_key].filter((k): k is string => !!k);
  if (r.status !== "created") return [];
  if (r.shape === "ticket") return r.ticket_keys?.slice(0, 1) ?? [];
  if (r.shape === "research_first" || r.shape === "sketch_first") return r.idea_key ? [r.idea_key] : [];
  return [r.initiative_key, ...(r.ticket_keys ?? [])].filter((k): k is string => !!k).slice(0, 6);
}

/** Which of the three buttons show. Start only for what has tickets and has not started; undo only for what was made. */
export function cardActions(p: PlanIdeaProgress): { start: boolean; reshape: boolean; undo: boolean } {
  const r = p.result;
  if (!r || p.state !== "done") return { start: false, reshape: false, undo: false };
  const made = r.status === "created";
  const buildable = made && (r.shape === "ticket" || r.shape === "extend" || r.shape === "initiative") && (r.ticket_keys?.length ?? 0) > 0 && !(r.started?.length);
  return { start: buildable, reshape: made || r.status === "duplicate" || r.status === "not_now", undo: made };
}

export type ReshapeOption = { shape: CardShape; initiative?: string; label: string };

/** The «Cambiar forma» menu: every shape but the one it has now; one «Ponerla en …» per open initiative it is not in. */
export function reshapeOptions(p: PlanIdeaProgress, initiatives: { key: string; title: string }[], language: Language): ReshapeOption[] {
  const w = PLAN_CARD_WORDS[language].as;
  const now = p.result?.status === "created" ? p.result.shape : undefined;
  const out: ReshapeOption[] = [];
  if (now !== "ticket") out.push({ shape: "ticket", label: w.ticket });
  for (const i of initiatives.filter((x) => !(now === "extend" && x.key === p.result?.initiative_key) && !(now === "initiative" && x.key === p.result?.initiative_key)).slice(0, 4))
    out.push({ shape: "extend", initiative: i.key, label: w.extend(i.title) });
  if (now !== "initiative") out.push({ shape: "initiative", label: w.initiative });
  if (now !== "sketch_first") out.push({ shape: "sketch_first", label: w.sketch_first });
  return out;
}
