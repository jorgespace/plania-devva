// PLA-I99-4: the module review card's part from the initiative's close (components/corriente/pendiente.tsx): the whole
// photo set and what QA found when it walked the initiative once. Pure, tested without a browser. No "@/" imports.
import { getLanguage, words, type Language } from "./i18n.js";
import { PENDIENTE_WORDS } from "./pendiente-words.js";

/** What the module review card carries from the close (src/api/module-review.ts, CloseCard). */
export type CierreCard = {
  photos: { label: string; path: string; viewport: string; image_url: string }[];
  findings: { step: string | null; step_title: string | null; what: string; where: string; blocks: boolean }[];
  notes: string | null;
  qa: boolean;
};

export type Hallazgo = { donde: string; texto: string; lugar: string; bloquea: boolean; etiqueta: string };

/** QA's findings as the card says them: blocking ones first, each with the step it names by its title (never its key). */
export function cierreHallazgos(c: Pick<CierreCard, "findings">, language: Language = getLanguage()): Hallazgo[] {
  const w = words(PENDIENTE_WORDS, language);
  return [...c.findings]
    .sort((a, b) => Number(b.blocks) - Number(a.blocks))
    .map((f) => ({
      donde: f.step_title ? w.cierrePaso(f.step_title) : w.cierreGeneral,
      texto: f.what,
      lugar: f.where,
      bloquea: f.blocks,
      etiqueta: f.blocks ? w.cierreBloquea : w.cierreNota,
    }));
}

/** The one line the findings fold behind («… 3 hallazgos, 1 hay que corregirlo»), or null when no QA run walked the
 *  initiative. The findings themselves open behind «Ver»: the card stays one screen tall with the answer buttons in view. */
export function cierreQaLinea(c: Pick<CierreCard, "findings" | "qa">, language: Language = getLanguage()): string | null {
  return c.qa ? words(PENDIENTE_WORDS, language).cierreQa(c.findings.length, c.findings.filter((f) => f.blocks).length) : null;
}
