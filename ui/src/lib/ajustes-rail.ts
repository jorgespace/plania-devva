// Ajustes redesign (canvas «Ajustes y Despliegue», boards Main, AjMovil and AjReglas): the door is a rail of sections
// on the left and the open section on the right; on the phone, the list first and then one section with a way back.
// The open section lives in the address as it always did (#ajustes-<section>), so the readiness list, the checklist and
// Despliegue's links still land on it. Each rail row says its section's value without opening it, and carries the
// amber count of what is left there. Pure and tested without a browser (test/ajustes-rail.test.ts).
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { AJUSTES_WORDS, type Ajustes } from "./ajustes.js";
import { AVANZADO_WORDS } from "./ajustes-avanzado.js";
import { AJUSTES_OPCIONALES_WORDS, porHacer, type Opcional } from "./ajustes-opcionales.js";
import { DOCS_WORDS } from "./docs-proyecto.js";
import { CUANDO_WORDS } from "./cuando-pregunta.js";

/** The door's sections, in the rail's order. Borrar goes apart, at the end. */
export const SECCIONES_AJUSTES = ["opcionales", "contexto", "pruebas", "vista", "pregunta", "arranque", "avanzado", "borrar"] as const;
export type SeccionAjustes = (typeof SECCIONES_AJUSTES)[number];

export const AJUSTES_RAIL_WORDS = defineWords({
  es: {
    rail: "Secciones de Ajustes",
    volver: "Ajustes",
    noLeido: "No se pudo leer",
    notas: (n: number) => (n === 0 ? "Sin notas" : n === 1 ? "1 nota" : `${n} notas`),
    biblioteca: (n: number) => (n === 0 ? "biblioteca vacía" : n === 1 ? "1 doc en la biblioteca" : `${n} docs en la biblioteca`),
    comandos: (n: number) => (n === 0 ? "Sin comandos" : n === 1 ? "1 comando" : `${n} comandos`),
    construccion: "construcción de producción",
    planOn: "Un plan espera tu «Sí, empiecen»",
    planOff: "Un plan empieza sin esperarte",
    nivel: (level: string, n: number) => `${level} en ${n}`,
    puerto: (port: number) => `puerto ${port}`,
    sinArranque: "Todavía no sabe cómo arrancarla",
    comoViene: "Todo como viene",
    cambiados: (n: number) => (n === 1 ? "1 ajuste cambiado" : `${n} ajustes cambiados`),
    sinGuardar: (n: number) => (n === 1 ? "1 cambio sin guardar" : `${n} cambios sin guardar`),
    borrar: "Su código y su repositorio se quedan",
  },
  en: {
    rail: "Settings sections",
    volver: "Settings",
    noLeido: "Could not be read",
    notas: (n: number) => (n === 0 ? "No notes" : n === 1 ? "1 note" : `${n} notes`),
    biblioteca: (n: number) => (n === 0 ? "empty library" : n === 1 ? "1 doc in the library" : `${n} docs in the library`),
    comandos: (n: number) => (n === 0 ? "No commands" : n === 1 ? "1 command" : `${n} commands`),
    construccion: "production build",
    planOn: "A plan waits for your «Yes, go ahead»",
    planOff: "A plan starts without waiting for you",
    nivel: (level: string, n: number) => `${level} on ${n}`,
    puerto: (port: number) => `port ${port}`,
    sinArranque: "It doesn't know how to start it yet",
    comoViene: "Everything as it comes",
    cambiados: (n: number) => (n === 1 ? "1 setting changed" : `${n} settings changed`),
    sinGuardar: (n: number) => (n === 1 ? "1 change not saved" : `${n} changes not saved`),
    borrar: "Its code and its repository stay",
  },
});

export const ajustesRailWords = (language: Language = getLanguage()) => words(AJUSTES_RAIL_WORDS, language);

/** A section's title, as its own heading says it. */
export function tituloSeccion(sec: SeccionAjustes, language: Language = getLanguage()): string {
  if (sec === "opcionales") return words(AJUSTES_OPCIONALES_WORDS, language).titulo;
  if (sec === "contexto") return words(DOCS_WORDS, language).titulo;
  if (sec === "arranque") return words(AVANZADO_WORDS, language).arranque.titulo;
  if (sec === "avanzado") return words(AVANZADO_WORDS, language).seccion.titulo;
  return words(AJUSTES_WORDS, language).secciones[sec].titulo;
}

const esSeccion = (s: string): s is SeccionAjustes => (SECCIONES_AJUSTES as readonly string[]).includes(s);

/** Which section is open, from the address's hash. With no hash (or one the door doesn't have), the checklist while it
 *  has something left, else Docs del proyecto; `elegida` says the address named it (the phone then shows the section,
 *  not the list). A section the door doesn't show (the checklist when nothing is left, Borrar without its sheet) falls
 *  back the same way. */
export function seccionElegida(hash: string, tiene: { opcionales: boolean; borrar: boolean }): { sec: SeccionAjustes; elegida: boolean } {
  const pedida = hash.replace(/^#/, "").replace(/^ajustes-/, "");
  const ok = esSeccion(pedida) && (pedida !== "opcionales" || tiene.opcionales) && (pedida !== "borrar" || tiene.borrar);
  if (ok) return { sec: pedida, elegida: true };
  return { sec: tiene.opcionales ? "opcionales" : "contexto", elegida: hash.startsWith("#ajustes-") && esSeccion(pedida) };
}

/** The amber count per rail row: the checklist's row says the total left, and each item left also counts on the row of
 *  the section where it is set. */
export function cuentasPorSeccion(items: Opcional[] | null): Partial<Record<SeccionAjustes, number>> {
  if (!items) return {};
  const out: Partial<Record<SeccionAjustes, number>> = {};
  const total = porHacer(items);
  if (total) out.opcionales = total;
  for (const o of items) if (!o.hecho && esSeccion(o.sec)) out[o.sec] = (out[o.sec] ?? 0) + 1;
  return out;
}

/** «Para que el equipo trabaje mejor»: «3 de 5 hechos», over the items that apply (3 to 5). */
export const resumenOpcionales = (items: Opcional[], language: Language = getLanguage()): string =>
  words(AJUSTES_OPCIONALES_WORDS, language).hechos(items.length - porHacer(items), items.length);

/** «Docs del proyecto»: the notes that exist and the library's docs. */
export function resumenDocs(a: Pick<Ajustes, "context" | "library">, language: Language = getLanguage()): string {
  const w = ajustesRailWords(language);
  return `${w.notas(a.context.filter((c) => c.doc_id).length)} · ${w.biblioteca(a.library?.length ?? 0)}`;
}

/** Whether QA also runs the host's production build (not when the owner removed it, or when there is none). */
export const conConstruccion = (b: Ajustes["build"]): boolean => !!b?.command && !b.off_reason;

/** «Lo que QA comprueba»: the commands, and the production build when it runs. */
export function resumenPruebas(a: Pick<Ajustes, "verify" | "build">, language: Language = getLanguage()): string {
  const w = ajustesRailWords(language);
  const n = w.comandos(a.verify.length);
  return conConstruccion(a.build) ? `${n} · ${w.construccion}` : n;
}

/** «Planes»: whether a plan waits for the owner. */
export const resumenPlanes = (planApproval: boolean, language: Language = getLanguage()): string => (planApproval ? ajustesRailWords(language).planOn : ajustesRailWords(language).planOff);

/** «Cuándo me pregunta»: how many free kinds sit at each level; the four fixed ones do not count. */
export function resumenPregunta(kinds: { fixed: boolean; stored: string }[], language: Language = getLanguage()): string {
  const w = ajustesRailWords(language);
  const levels = words(CUANDO_WORDS, language).levels as Record<string, string>;
  const free = kinds.filter((k) => !k.fixed);
  return (["always", "at_end"] as const)
    .map((l) => [l, free.filter((k) => k.stored === l).length] as const)
    .filter(([, n]) => n > 0)
    .map(([l, n]) => w.nivel(levels[l] ?? l, n))
    .join(" · ");
}

/** A start command without its options: «pnpm dev --port {port}» → «pnpm dev». */
export const comandoSolo = (command: string): string => {
  const out: string[] = [];
  for (const word of command.trim().split(/\s+/)) {
    if (!word || word.startsWith("-") || word.includes("{") || word.includes("=")) break;
    out.push(word);
  }
  return out.join(" ") || command.trim();
};

/** «Cómo arranca la app»: the command without its options and the port. */
export function resumenArranque(capture: Ajustes["capture"], language: Language = getLanguage()): string {
  const w = ajustesRailWords(language);
  return capture?.start_command ? `${comandoSolo(capture.start_command)} · ${w.puerto(capture.port)}` : w.sinArranque;
}

/** «Avanzado»: a row half edited says so first; else how many settings are not their default. */
export function resumenAvanzado(avanzado: Ajustes["avanzado"], sinGuardar = 0, language: Language = getLanguage()): string {
  const w = ajustesRailWords(language);
  if (sinGuardar > 0) return w.sinGuardar(sinGuardar);
  const n = avanzado.filter((f) => f.value !== null && f.value !== undefined).length;
  return n ? w.cambiados(n) : w.comoViene;
}
