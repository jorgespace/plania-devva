// PLA-I86-10 (fork PLA-I3-15) «Cuándo me pregunta»: the words and the pure shaping of the owner's data (GET /api/projects/:slug/asking),
// tested without a browser. Every word the owner reads here, in Spanish and in the
// English the repo keeps beside it. The page is ui/src/components/corriente/cuando-pregunta.tsx.
// Pure: no "@/" imports, because node tests import this file.
import { defineWords, words, type Language } from "./i18n.js";
import { FALLBACK_LOCALES } from "./locale.js";

export type WorkKind = "screen" | "behaviour" | "internal" | "research" | "payments" | "deleting_data" | "sign_in" | "releases";
export type AskLevel = "always" | "at_end";
export type PresetId = "cuidado" | "final";
export type Layer = "build" | "verify" | "redo";
type LayerUse = { tokens: number; runs: number; unknown: number };
export type KindRead = {
  kind: WorkKind;
  fixed: boolean;
  level: AskLevel;
  stored: AskLevel;
  ignored: "fixed_kind" | null;
  choices: AskLevel[];
  streak: number;
  needed: number;
  offer: AskLevel | null;
  price: { kind: WorkKind; accepted: number; layers: Record<Layer, LayerUse>; per_accepted: Record<Layer, number | null>; unknown_runs: number };
};
export type AskingRead = { project: string; version: number; offer_after: number; fixed: string[]; kinds: KindRead[]; unknown_runs: number };

export const CUANDO_WORDS = defineWords({
  es: {
    title: "Cuándo me pregunta",
    // PLA-I86-10: the page's own words (ui/src/components/corriente/cuando-pregunta.tsx), as mockup pass 1 shows them.
    lead: "Por tipo de trabajo, cuándo te llega una entrega para que la aceptes.",
    subs: {
      screen: "pantallas, textos y colores",
      behaviour: "lo que pasa al tocar algo",
      internal: "código por dentro, sin cambio a la vista",
      research: "investigaciones y planes",
    } as Partial<Record<WorkKind, string>>,
    presetsLabel: "Forma rápida",
    presets: { cuidado: "Todo me pregunta", final: "Al final" } as Record<PresetId, string>,
    expert: "Modo experto",
    capKind: "Tipo de trabajo",
    capFlow: "equipo → tu app",
    capStop: "◆ te llega a ti",
    // Ajustes redesign: the diamond is drawn beside the words (canvas board AjPregunta).
    capStopSolo: "te llega a ti",
    expertAria: "settings.asking en texto",
    capWhen: "Cuándo te pregunta",
    radioLabel: (kind: string) => `Cuándo te pregunta: ${kind}`,
    seeCost: "ver costo",
    costTitle: (kind: string) => `Costo por cambio aceptado · ${kind}`,
    costLabel: "Costo por cambio aceptado",
    total: "Total",
    lockTitle: "Siempre",
    lockSub: "no se puede cambiar",
    footBefore: "«Aceptar solo» y la revisión por módulo siguen en ",
    footLink: "Avanzado",
    footAfter: "; estos niveles no los cambian.",
    expertSub: "El mismo ajuste en texto. Lo que escribas aquí mueve los canales; lo de los canales se escribe aquí.",
    codeSynced: "Al día con los canales.",
    codeSaved: "Guardado. Los canales ya lo muestran.",
    codeUnreadable: "No se puede leer: revisa comas y comillas.",
    codeNoLevels: "Falta asking.levels.",
    codeFixed: (kind: string) => `«${kind}» siempre te pregunta: no se puede bajar.`,
    codeUnknownKind: (k: string) => `«${k}» no es un tipo de trabajo.`,
    codeBadLevel: (l: string) => `«${l}» no es un nivel: always o at_end.`,
    factOffer: "Oferta después de",
    factOfferValue: (n: number) => `${n} aceptadas`,
    factFixed: "Fijos en always",
    saveFailed: "No se pudo guardar. Vuelve a intentarlo.",
    readWhat: "cuándo te pregunta",
    locale: FALLBACK_LOCALES.es,
    ago: (h: number) => (h < 1 ? "hace un momento" : h < 24 ? `hace ${h} h` : h < 48 ? "ayer" : `hace ${Math.round(h / 24)} días`),
    shortKinds: { screen: "se ve", behaviour: "hace", internal: "adentro", research: "decide", payments: "pagos", deleting_data: "borra", sign_in: "sesión", releases: "publica" } as Record<WorkKind, string>,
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
    levels: { always: "Siempre", at_end: "Al final" } as Record<AskLevel, string>,
    levelHelp: {
      always: "Te llega cada entrega y tú la aceptas.",
      // PLA-I108-6: what «Al final» means now.
      at_end: "PO aprueba cada paso con las comprobaciones en verde. A ti te llega la iniciativa terminada, una sola vez.",
    } as Record<AskLevel, string>,
    fixed: "Siempre te pregunta: no se puede cambiar.",
    offer: (kind: string, level: string, n: number) => `Aceptaste ${n} entregas seguidas de «${kind}» sin pedir cambios. ¿Pasar a «${level}»?`,
    accept: (level: string) => `Pasar a «${level}»`,
    streak: (n: number, needed: number) => `${n} de ${needed} entregas aceptadas sin cambios`,
    price: (tokens: string) => `${tokens} por cambio aceptado`,
    noPrice: "Sin datos todavía",
    unknown: (n: number) => (n === 1 ? "1 corrida sin datos de uso" : `${n} corridas sin datos de uso`),
    layers: { build: "Construir", verify: "Revisar", redo: "Rehacer tras pedir cambios" } as Record<Layer, string>,
    tokens: (n: string) => `${n} tokens`,
  },
  en: {
    title: "When I am asked",
    lead: "Per kind of work, when a delivery reaches you for you to accept it.",
    subs: {
      screen: "screens, texts and colours",
      behaviour: "what happens when you tap something",
      internal: "code inside, no visible change",
      research: "research and plans",
    } as Partial<Record<WorkKind, string>>,
    presetsLabel: "Quick choice",
    presets: { cuidado: "Everything asks me", final: "At the end" } as Record<PresetId, string>,
    expert: "Expert mode",
    capKind: "Kind of work",
    capFlow: "team → your app",
    capStop: "◆ reaches you",
    capStopSolo: "reaches you",
    expertAria: "settings.asking as text",
    capWhen: "When it asks you",
    radioLabel: (kind: string) => `When it asks you: ${kind}`,
    seeCost: "see cost",
    costTitle: (kind: string) => `Cost per accepted change · ${kind}`,
    costLabel: "Cost per accepted change",
    total: "Total",
    lockTitle: "Always",
    lockSub: "cannot be changed",
    footBefore: "«Accept by itself» and the module review stay in ",
    footLink: "Advanced",
    footAfter: "; these levels do not change them.",
    expertSub: "The same setting as text. What you write here moves the channels; what the channels show is written here.",
    codeSynced: "In step with the channels.",
    codeSaved: "Saved. The channels show it already.",
    codeUnreadable: "It cannot be read: check commas and quotes.",
    codeNoLevels: "asking.levels is missing.",
    codeFixed: (kind: string) => `«${kind}» always asks you: it cannot be lowered.`,
    codeUnknownKind: (k: string) => `«${k}» is not a kind of work.`,
    codeBadLevel: (l: string) => `«${l}» is not a level: always or at_end.`,
    factOffer: "Offer after",
    factOfferValue: (n: number) => `${n} accepted`,
    factFixed: "Fixed at always",
    saveFailed: "It could not be saved. Try again.",
    readWhat: "when it asks you",
    locale: FALLBACK_LOCALES.en,
    ago: (h: number) => (h < 1 ? "just now" : h < 24 ? `${h} h ago` : h < 48 ? "yesterday" : `${Math.round(h / 24)} days ago`),
    shortKinds: { screen: "seen", behaviour: "does", internal: "inside", research: "decides", payments: "payments", deleting_data: "deletes", sign_in: "sign-in", releases: "publishes" } as Record<WorkKind, string>,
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
    levels: { always: "Always", at_end: "At the end" } as Record<AskLevel, string>,
    levelHelp: {
      always: "Every delivery reaches you and you accept it.",
      at_end: "The product owner approves each step on green checks. The finished initiative reaches you once.",
    } as Record<AskLevel, string>,
    fixed: "It always asks you: this cannot be changed.",
    offer: (kind: string, level: string, n: number) => `You accepted ${n} deliveries of «${kind}» in a row without asking for changes. Switch to «${level}»?`,
    accept: (level: string) => `Switch to «${level}»`,
    streak: (n: number, needed: number) => `${n} of ${needed} deliveries accepted without changes`,
    price: (tokens: string) => `${tokens} per accepted change`,
    noPrice: "No data yet",
    unknown: (n: number) => (n === 1 ? "1 run with no usage data" : `${n} runs with no usage data`),
    layers: { build: "Building", verify: "Reviewing", redo: "Redoing after changes were asked" } as Record<Layer, string>,
    tokens: (n: string) => `${n} tokens`,
  },
});

const LAYERS: Layer[] = ["build", "verify", "redo"];
const fmt = (n: number, language: Language) => new Intl.NumberFormat(FALLBACK_LOCALES[language]).format(n);

export type KindRow = {
  kind: WorkKind;
  label: string;
  level: string;
  help: string;
  locked: string | null; // the fixed kinds' line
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
      choices: k.choices.map((l) => ({ level: l, label: w.levels[l], current: l === k.level })),
      offer: k.offer && !k.fixed ? { level: k.offer, text: w.offer(w.kinds[k.kind], w.levels[k.offer], k.streak), button: w.accept(w.levels[k.offer]) } : null,
      streak: k.fixed ? null : w.streak(Math.min(k.streak, k.needed), k.needed),
      price: known.length ? w.price(w.tokens(fmt(known.reduce((a, b) => a + b, 0), lang))) : w.noPrice,
      layers: LAYERS.map((l) => ({ layer: l, label: w.layers[l], value: k.price.per_accepted[l] === null ? w.noPrice : w.tokens(fmt(k.price.per_accepted[l]!, lang)) })),
      unknown: k.price.unknown_runs > 0 ? w.unknown(k.price.unknown_runs) : null,
    };
  });
}

// PLA-I86-10: the quick choice, one decision for the four kinds the owner may change. PLA-I93-3: «Confío en lo
// probado» went with «Solo si falla»; the two left are every delivery, or only the finished one.
export const FREE_KINDS = ["screen", "behaviour", "internal", "research"] as const satisfies readonly WorkKind[];
export const PRESETS: { id: PresetId; levels: Record<(typeof FREE_KINDS)[number], AskLevel> }[] = [
  { id: "cuidado", levels: { screen: "always", behaviour: "always", internal: "always", research: "always" } },
  { id: "final", levels: { screen: "at_end", behaviour: "at_end", internal: "at_end", research: "at_end" } },
];
/** The level a preset sets for a kind. */
export const presetLevel = (id: PresetId, kind: (typeof FREE_KINDS)[number]): AskLevel => PRESETS.find((p) => p.id === id)!.levels[kind];
/** Which preset the stored levels match, if any. */
export const presetOf = (stored: Partial<Record<WorkKind, AskLevel>>): PresetId | null =>
  PRESETS.find((p) => FREE_KINDS.every((k) => (stored[k] ?? "always") === p.levels[k]))?.id ?? null;

/** Expert mode: the owner's text checked as the server checks it; the levels to store, or what is wrong in words. */
export function parseExpert(text: string, language?: Language): { ok: true; levels: Record<(typeof FREE_KINDS)[number], AskLevel> } | { ok: false; why: string } {
  const w = words(CUANDO_WORDS, language);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, why: w.codeUnreadable };
  }
  const lv = (v as { asking?: { levels?: unknown } } | null)?.asking?.levels;
  if (!lv || typeof lv !== "object" || Array.isArray(lv)) return { ok: false, why: w.codeNoLevels };
  const fixed = ["payments", "deleting_data", "sign_in", "releases"];
  for (const [k, l] of Object.entries(lv as Record<string, unknown>)) {
    if (fixed.includes(k)) {
      if (l !== "always") return { ok: false, why: w.codeFixed(w.kinds[k as WorkKind]) };
      continue;
    }
    if (!(FREE_KINDS as readonly string[]).includes(k)) return { ok: false, why: w.codeUnknownKind(k) };
    if (l !== "always" && l !== "at_end") return { ok: false, why: w.codeBadLevel(String(l)) };
  }
  const levels = Object.fromEntries(FREE_KINDS.map((k) => [k, ((lv as Record<string, AskLevel>)[k] ?? "always") as AskLevel])) as Record<(typeof FREE_KINDS)[number], AskLevel>;
  return { ok: true, levels };
}

/** The stops a kind's channel draws: where a delivery stops for the owner at its effective level. */
export const stopsOf = (level: AskLevel): number[] => (level === "always" ? [70, 125, 180] : level === "at_end" ? [214] : []);
