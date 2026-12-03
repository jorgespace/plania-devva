// PLA-I3-14 «El turno de noche»: the words and the pure shaping of the owner's data (GET /api/projects/:slug/night),
// tested without a browser. Every word the owner reads here, in Spanish and in the English the repo keeps beside it.
// No page uses it yet: the screen's page is a later step.
// Pure: no "@/" imports, because node tests import this file.
import { defineWords, words, type Language } from "./i18n.js";

export type MissionState = "waiting" | "working" | "verifying" | "passed" | "failed" | "stopped";
export type NightBudgetRead = { share_pct: number; used_pct: number | null; window: "ok" | "warn" | "stopped" | "unknown"; stop: "off" | "share" | "window" | "unknown" | null };
export type MissionRead = {
  id: string;
  key: string;
  title: string | null;
  state: MissionState;
  end_reason: string | null;
  attempts: { n: number; outcome: "passed" | "failing" | null; failing: string[] }[];
  budget: { attempts: number; plan_tokens: number };
  used_tokens: number;
  next: number | null;
  card: boolean;
};
export type NightRead = {
  project: string;
  settings: { share_pct: number; from_hour: number; to_hour: number; attempts: number; plan_tokens: number };
  night_now: boolean;
  budget: NightBudgetRead;
  missions: MissionRead[];
};

export const NOCHE_WORDS = defineWords({
  es: {
    title: "Turno de noche",
    off: "Apagado: no hay trabajo de noche. Dale una parte del plan semanal para encenderlo.",
    hours: (from: number, to: number) => `De ${String(from).padStart(2, "0")}:00 a ${String(to).padStart(2, "0")}:00`,
    share: (used: string, share: number) => `Usó ${used} de ${share} % del plan de la semana`,
    shareUnknown: (share: number) => `No se sabe cuánto usó de ${share} % del plan de la semana; no empieza nada hasta saberlo`,
    states: {
      waiting: "En espera",
      working: "Construyendo",
      verifying: "Comprobando",
      passed: "Pasó sus pruebas",
      failed: "No lo logró",
      stopped: "Detenido",
    } as Record<MissionState, string>,
    reasons: {
      proven: "Todo lo que aprobaste pasa sus pruebas.",
      attempts: "Se acabaron los intentos.",
      plan: "Se acabó el plan que le diste.",
      no_seat: "No hay quien construya o compruebe en el proyecto.",
      world_off: "La copia de prueba se apagó.",
      no_behaviours: "Ya no tiene comportamientos aprobados.",
      day: "Llegó el día; sigue la próxima noche.",
      share: "Se usó la parte del plan de esta semana; sigue cuando haya.",
      window: "El plan está en su límite por ahora; sigue cuando baje.",
      unknown: "No se sabe cuánto plan queda; sigue cuando se sepa.",
      held: "No se pudo arrancar; sigue la próxima vez.",
      owner: "Lo detuviste tú.",
      moved_on: "El paso ya siguió su camino.",
    } as Record<string, string>,
    attempt: (n: number, of: number) => `Intento ${n} de ${of}`,
    stillFailing: (failing: string[]) => `Sigue fallando: ${failing.map((f) => `«${f}»`).join("; ")}`,
    next: (n: number) => `Va ${n}.º esta noche`,
    stop: "Detener",
    nothingPublished: "De noche no se publica nada y no entra nada que siempre te pregunta.",
  },
  en: {
    title: "Night shift",
    off: "Off: no night work. Give it a share of the weekly plan to turn it on.",
    hours: (from: number, to: number) => `From ${String(from).padStart(2, "0")}:00 to ${String(to).padStart(2, "0")}:00`,
    share: (used: string, share: number) => `Used ${used} of ${share}% of the week's plan`,
    shareUnknown: (share: number) => `How much of ${share}% of the week's plan it used is not known; nothing starts until it is`,
    states: {
      waiting: "Waiting",
      working: "Building",
      verifying: "Checking",
      passed: "Passed its tests",
      failed: "Did not get there",
      stopped: "Stopped",
    } as Record<MissionState, string>,
    reasons: {
      proven: "Everything you approved passes its tests.",
      attempts: "The attempts ran out.",
      plan: "The plan you gave it ran out.",
      no_seat: "Nobody in the project builds or checks.",
      world_off: "The test copy was turned off.",
      no_behaviours: "It has no approved behaviours any more.",
      day: "Day came; it goes on next night.",
      share: "This week's share of the plan is used; it goes on when there is some.",
      window: "The plan is at its limit for now; it goes on when it comes down.",
      unknown: "How much plan is left is not known; it goes on once it is.",
      held: "It could not start; it goes on next time.",
      owner: "You stopped it.",
      moved_on: "The step already went its way.",
    } as Record<string, string>,
    attempt: (n: number, of: number) => `Attempt ${n} of ${of}`,
    stillFailing: (failing: string[]) => `Still failing: ${failing.map((f) => `“${f}”`).join("; ")}`,
    next: (n: number) => `Goes ${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"} tonight`,
    stop: "Stop",
    nothingPublished: "At night nothing is published and nothing that always asks you goes in.",
  },
});

/** The share line: how much of the week's share night work used, or why it is off. */
export function shareLine(read: Pick<NightRead, "settings" | "budget">, lang?: Language): string {
  const w = words(NOCHE_WORDS, lang);
  if (read.settings.share_pct <= 0) return w.off;
  if (read.budget.used_pct == null) return w.shareUnknown(read.settings.share_pct);
  const used = `${Math.round(read.budget.used_pct * 10) / 10} %`.replace(" %", lang === "en" ? "%" : " %");
  return w.share(used, read.settings.share_pct);
}

/** A mission in a few lines: its state, why it ended, the attempt it is on, what still fails. */
export function missionLines(m: MissionRead, lang?: Language): string[] {
  const w = words(NOCHE_WORDS, lang);
  const last = m.attempts[m.attempts.length - 1];
  const lines = [w.states[m.state]];
  if (m.end_reason && w.reasons[m.end_reason]) lines.push(w.reasons[m.end_reason]!);
  if (last) lines.push(w.attempt(last.n, m.budget.attempts));
  if (last?.failing.length && m.state !== "passed") lines.push(w.stillFailing(last.failing));
  if (m.next != null && (m.state === "waiting" || m.state === "stopped")) lines.push(w.next(m.next));
  return lines;
}

/** Whether the owner may stop it from the screen. */
export const canStop = (m: Pick<MissionRead, "state" | "end_reason">): boolean =>
  m.state === "waiting" || m.state === "working" || m.state === "verifying" || (m.state === "stopped" && m.end_reason !== "owner" && m.end_reason !== "moved_on");
