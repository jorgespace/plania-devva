// PLA-303: the project's accept-by-itself switches (components/corriente/pendiente.tsx AutoSwitches) read as one rule.
// Under one review per module (velocidad.revision por_modulo, the default) green steps go into the test copy by
// themselves whatever «Aprobar sola» says, so that switch read «Aprobar sola si las pruebas pasan · apagado» as if
// nothing went in alone. There the rule comes first, the switch names only what it adds (the risky ones and those
// without photos), «Solo lo que no se ve» (no effect there) is not offered, and the line under them says when a
// delivery goes in by itself. Pure; test/pla-303-aprobar-sola.test.ts reads it with node.
import type { OrgProject } from "./api.js";
import { getLanguage, words, type Language } from "./i18n.js";
import { PENDIENTE_WORDS } from "./pendiente-words.js";

export type AutoView = {
  /** The «Aprobar sola» switch's label (the switch adds « · encendido / apagado»). */
  label: string;
  /** Whether «Solo lo que no se ve» is offered. */
  invisible: boolean;
  /** Under one review per module: which steps go in alone and which wait for him, before the switch. */
  rule: string | null;
  /** The oldest open delivery: going in by itself, or why it did not. */
  status: string | null;
  /** The quiet foot line when there is nothing to say about a delivery. */
  hint: string | null;
};

export function autoView(a: OrgProject["auto_accept"], opts: { compact?: boolean } = {}, language: Language = getLanguage()): AutoView {
  const w = words(PENDIENTE_WORDS, language);
  const on = !!a?.on;
  const invisible = !!a?.invisible;
  const modulo = !!a?.modulo;
  const status = a?.entra ? w.entraSola(a.hold) : (on || invisible || modulo) && a?.hold ? w.notAccepted(a.hold) : null;
  return {
    label: modulo ? w.autoAcceptModulo : w.autoAccept,
    invisible: !on && !modulo,
    rule: modulo ? w.moduloHint : null,
    status,
    hint: status || opts.compact ? null : w.autoHint,
  };
}
