// Why a run failed, in the owner's words: the reasons Calidad, an idea's row (PLA-356) and a project's light (PLA-382)
// share. Pure, with no API client, so the server reads it too (src/api/company-org.ts).
import { arranqueReason } from "./arranque.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export const RUN_REASON_WORDS = defineWords({
  es: {
    reasons: {
      error_max_turns: "Llegó al tope de turnos",
      error_during_execution: "Error durante la ejecución",
      timeout: "Se acabó el tiempo",
      "no result": "Terminó sin dar resultado",
      // PLA-I2-12: Claude Code signed out on this machine; the machine check page has the fix.
      "signed out": "Sin sesión de Claude en esta máquina",
      // PLA-I103-8: the model declined to go on (a safety refusal), apart from an ordinary failure.
      "model refusal": "El modelo se negó a seguir",
      start: "No pudo arrancar",
      "start lost": "Se perdió al arrancar",
      orphaned: "Quedó a medias al reiniciar Plania",
      "base not allowed": "La rama de origen no está permitida",
      "no repo": "No encontró el repositorio",
      "pack file in the diff": "Dejó archivos de sus instrucciones en el cambio",
      unknown: "Sin motivo registrado",
    } as Record<string, string>,
  },
  en: {
    reasons: {
      error_max_turns: "Hit the turn limit",
      error_during_execution: "Error while running",
      timeout: "Ran out of time",
      "no result": "Ended without a result",
      "signed out": "No Claude session on this machine",
      "model refusal": "The model declined to go on",
      start: "Couldn't start",
      "start lost": "Got lost while starting",
      orphaned: "Left half done when Plania restarted",
      "base not allowed": "The starting branch is not allowed",
      "no repo": "Didn't find the repository",
      "pack file in the diff": "Left files from its instructions in the change",
      unknown: "No reason recorded",
    },
  },
});

// NEWPROJ-5: a start-up failure without a word here takes its words from lib/arranque.ts.
export const reasonWord = (reason: string, language: Language = getLanguage()): string =>
  words(RUN_REASON_WORDS, language).reasons[reason] ?? arranqueReason(reason, language)?.por ?? reason.replace(/_/g, " ");

/** "error_max_turns (41 turns, session c1)" → "error_max_turns". */
export const reasonKey = (rest: string): string => (/after timeout\s*$/i.test(rest) ? "timeout" : rest.split("(")[0]!.trim() || "unknown");

/** PLA-356: only why a failed run failed («Llegó al tope de turnos»); a line of another shape stays as it is. */
export function reasonOf(summary: string, language: Language = getLanguage()): string {
  const m = /^fail:\s*(.*)$/i.exec(summary.trim());
  return m ? reasonWord(reasonKey(m[1]!), language) : summary;
}
