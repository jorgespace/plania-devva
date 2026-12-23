// PLA-I102-2 (PLA-IDEA46): «No cuadra» and «Supuestos» were two tool tabs of the idea's desk. PLA-I117-5 drew them as
// one deck under the turn (ficha-mesa-baraja.tsx); what stays here is «Pídele pruebas». Data: lib/ficha-cuadra.ts.
import type { IdeaAssumption } from "@/lib/api";
import { words } from "@/lib/i18n";
import { FICHA_CUADRA_WORDS } from "@/lib/ficha-cuadra-words";
import { currentAnswer } from "@/lib/ficha-cuadra";
import type { CorrienteActs } from "./acts";

const say = () => words(FICHA_CUADRA_WORDS);

/** «Pídele pruebas»: for now a note to Research on the idea. One place, so it can later ask through «Investigar». */
// PLA-I102-4: the request goes to Research as one question about the idea («Investigar»), answered on this desk.
export function pidelePruebas(acts: Pick<CorrienteActs, "investigar">, slug: string, key: string, a: Pick<IdeaAssumption, "question" | "answers" | "owner">): void {
  acts.investigar(slug, key, say().askText(a.question, currentAnswer(a) ?? "").slice(0, 500));
}
