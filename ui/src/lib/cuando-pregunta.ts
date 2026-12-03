// PLA-I3-15 «Cuándo me pregunta»: the words and the pure shaping of the owner's data (GET /api/projects/:slug/asking,
// .../asking/sample, .../asking/reel), tested without a browser. Every word the owner reads here, in Spanish and in the
// English the repo keeps beside it. No page uses it yet: the screen's page is a later step.
// Pure: no "@/" imports, because node tests import this file.
import { defineWords, words, type Language } from "./i18n.js";
import { FALLBACK_LOCALES } from "./locale.js";

export type WorkKind = "screen" | "behaviour" | "internal" | "research" | "payments" | "deleting_data" | "sign_in" | "releases";
export type AskLevel = "always" | "at_end" | "on_failure";
export type Layer = "build" | "scenarios" | "verify" | "redo";
type LayerUse = { tokens: number; runs: number; unknown: number };
export type KindRead = {
  kind: WorkKind;
  fixed: boolean;
  level: AskLevel;
  stored: AskLevel;
  ignored: "fixed_kind" | "world_off" | null;
  choices: AskLevel[];
  streak: number;
  needed: number;
  offer: AskLevel | null;
  price: { kind: WorkKind; accepted: number; layers: Record<Layer, LayerUse>; per_accepted: Record<Layer, number | null>; unknown_runs: number };
};
export type AskingRead = { project: string; version: number; world_on: boolean; offer_after: number; sample_rate: number; fixed: string[]; kinds: KindRead[]; unknown_runs: number };

export const CUANDO_WORDS = defineWords({
  es: {
    title: "Cuándo me pregunta",
    kinds: {
      screen: "Lo que se ve",
      behaviour: "Lo que hace la app",
      internal: "Lo de adentro",
      research: "Investigar y decidir",
      payments: "Pagos",
      deleting_data: "Borrar datos",
      sign_in: "Iniciar sesión",
      releases: "Publicar",
    } as Record<WorkKind, string>,
    levels: { always: "Siempre", at_end: "Al final", on_failure: "Solo si falla" } as Record<AskLevel, string>,
    levelHelp: {
      always: "Te llega cada entrega y tú la aceptas.",
      at_end: "Te llega la entrega ya terminada y tú la aceptas; es el paso antes de «Solo si falla».",
      on_failure: "Si todo lo que aprobaste se prueba y no falla nada, entra sola; si algo falla, te llega.",
    } as Record<AskLevel, string>,
    fixed: "Siempre te pregunta: no se puede cambiar.",
    worldOff: "«Solo si falla» necesita la copia de prueba encendida; mientras tanto funciona como «Al final».",
    offer: (kind: string, level: string, n: number) => `Aceptaste ${n} entregas seguidas de «${kind}» sin pedir cambios. ¿Pasar a «${level}»?`,
    accept: (level: string) => `Pasar a «${level}»`,
    streak: (n: number, needed: number) => `${n} de ${needed} entregas aceptadas sin cambios`,
    price: (tokens: string) => `${tokens} por cambio aceptado`,
    noPrice: "Sin datos todavía",
    unknown: (n: number) => (n === 1 ? "1 corrida sin datos de uso" : `${n} corridas sin datos de uso`),
    layers: { build: "Construir", scenarios: "Escribir las pruebas ocultas", verify: "Revisar y grabar el video", redo: "Rehacer tras pedir cambios" } as Record<Layer, string>,
    tokens: (n: string) => `${n} tokens`,
    sampleTitle: "Entró sola: échale un ojo",
    reelTitle: (day: string) => `Lo que entró solo el ${day}`,
    reelEmpty: "Hoy no entró nada solo.",
    seen: "Ya lo vi",
    holds: {
      not_in_review: "Ya no está en revisión.",
      not_code: "No es un cambio de código con su PR.",
      level: "Este tipo de trabajo te pregunta.",
      world_off: "La copia de prueba está apagada.",
      no_behaviours: "No tiene comportamientos aprobados que probar.",
      not_proven: "No todo lo que aprobaste está probado.",
      no_clip: "Falta el video de prueba.",
      clip_stale: "El video de prueba ya no muestra la última prueba.",
      photo_wrong: "Las fotos salieron en otra página.",
      waived: "Tiene un punto exento.",
      failing: "Algo falla.",
      ci: "Las pruebas en GitHub fallan o siguen corriendo.",
      no_pr: "Todavía no se lee el PR.",
      pr_closed: "El PR ya no está abierto.",
      wrong_base: "El PR no va a la rama de trabajo.",
      no_pass_on_head: "Falta una prueba que pase en el último commit.",
      stack: "Espera al paso que va debajo.",
    } as Record<string, string>,
  },
  en: {
    title: "When I am asked",
    kinds: {
      screen: "What you see",
      behaviour: "What the app does",
      internal: "What is inside",
      research: "Research and decisions",
      payments: "Payments",
      deleting_data: "Deleting data",
      sign_in: "Signing in",
      releases: "Publishing",
    } as Record<WorkKind, string>,
    levels: { always: "Always", at_end: "At the end", on_failure: "Only if it fails" } as Record<AskLevel, string>,
    levelHelp: {
      always: "Every delivery reaches you and you accept it.",
      at_end: "The finished delivery reaches you and you accept it; it is the step before «Only if it fails».",
      on_failure: "If everything you approved is proven and nothing fails, it goes in by itself; if something fails, it reaches you.",
    } as Record<AskLevel, string>,
    fixed: "It always asks you: this cannot be changed.",
    worldOff: "«Only if it fails» needs the test copy on; until then it works as «At the end».",
    offer: (kind: string, level: string, n: number) => `You accepted ${n} deliveries of «${kind}» in a row without asking for changes. Switch to «${level}»?`,
    accept: (level: string) => `Switch to «${level}»`,
    streak: (n: number, needed: number) => `${n} of ${needed} deliveries accepted without changes`,
    price: (tokens: string) => `${tokens} per accepted change`,
    noPrice: "No data yet",
    unknown: (n: number) => (n === 1 ? "1 run with no usage data" : `${n} runs with no usage data`),
    layers: { build: "Building", scenarios: "Writing the hidden tests", verify: "Reviewing and recording the clip", redo: "Redoing after changes were asked" } as Record<Layer, string>,
    tokens: (n: string) => `${n} tokens`,
    sampleTitle: "It went in by itself: take a look",
    reelTitle: (day: string) => `What went in by itself on ${day}`,
    reelEmpty: "Nothing went in by itself today.",
    seen: "I have seen it",
    holds: {
      not_in_review: "It is no longer in review.",
      not_code: "It is not a code change with its PR.",
      level: "This kind of work asks you.",
      world_off: "The test copy is off.",
      no_behaviours: "It has no approved behaviours to prove.",
      not_proven: "Not everything you approved is proven.",
      no_clip: "The proof clip is missing.",
      clip_stale: "The proof clip no longer shows the latest proof.",
      photo_wrong: "The photos were taken on another page.",
      waived: "It has a waived check.",
      failing: "Something fails.",
      ci: "The checks on GitHub fail or are still running.",
      no_pr: "The PR cannot be read yet.",
      pr_closed: "The PR is no longer open.",
      wrong_base: "The PR does not go to the working branch.",
      no_pass_on_head: "A passing test on the latest commit is missing.",
      stack: "It waits for the step under it.",
    } as Record<string, string>,
  },
});

const LAYERS: Layer[] = ["build", "scenarios", "verify", "redo"];
const fmt = (n: number, language: Language) => new Intl.NumberFormat(FALLBACK_LOCALES[language]).format(n);

export type KindRow = {
  kind: WorkKind;
  label: string;
  level: string;
  help: string;
  locked: string | null; // the fixed kinds' line
  note: string | null; // «Solo si falla» without the world
  choices: { level: AskLevel; label: string; current: boolean }[];
  offer: { level: AskLevel; text: string; button: string } | null;
  streak: string | null;
  price: string; // known tokens per accepted change, all layers
  layers: { layer: Layer; label: string; value: string }[];
  unknown: string | null;
};

/** One row per kind, in the server's order: its level, the owner's choices, the offer and its price. */
export function kindRows(read: AskingRead, language?: Language): KindRow[] {
  const w = words(CUANDO_WORDS, language);
  const lang = language ?? "es";
  return read.kinds.map((k) => {
    const per = LAYERS.map((l) => k.price.per_accepted[l]);
    const known = per.filter((x): x is number => x !== null);
    return {
      kind: k.kind,
      label: w.kinds[k.kind],
      level: w.levels[k.level],
      help: w.levelHelp[k.level],
      locked: k.fixed ? w.fixed : null,
      note: k.ignored === "world_off" ? w.worldOff : null,
      choices: k.choices.map((l) => ({ level: l, label: w.levels[l], current: l === k.level })),
      offer: k.offer && !k.fixed ? { level: k.offer, text: w.offer(w.kinds[k.kind], w.levels[k.offer], k.streak), button: w.accept(w.levels[k.offer]) } : null,
      streak: k.fixed ? null : w.streak(Math.min(k.streak, k.needed), k.needed),
      price: known.length ? w.price(w.tokens(fmt(known.reduce((a, b) => a + b, 0), lang))) : w.noPrice,
      layers: LAYERS.map((l) => ({ layer: l, label: w.layers[l], value: k.price.per_accepted[l] === null ? w.noPrice : w.tokens(fmt(k.price.per_accepted[l]!, lang)) })),
      unknown: k.price.unknown_runs > 0 ? w.unknown(k.price.unknown_runs) : null,
    };
  });
}

/** Why a delivery did not go in by itself, from the server's hold code; null for a code it does not know. */
export const holdText = (hold: string, language?: Language): string | null => words(CUANDO_WORDS, language).holds[hold] ?? null;
