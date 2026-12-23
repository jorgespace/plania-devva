// PLA-I2-10: the words of Hecho (ui/src/components/corriente/hecho.tsx). PLA-135: Archivo's words left with its door.
import { defineWords } from "./i18n.js";

const NUM_ES = ["Cero", "Una", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve", "Diez"];
const NUM_EN = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const numEs = (n: number) => (n <= 10 ? NUM_ES[n]! : String(n));
const numEn = (n: number) => (n <= 10 ? NUM_EN[n]! : String(n));

// Redesign (canvas «Todo, Mapa y Marca redesign», board TodoHecho): one sentence per day, what its steps belonged to.
// parents: the initiative title of each step shown (null: a loose step); n: every step of the day (the list is capped).
export type HechoDia = { n: number; parents: (string | null)[]; closed: string[]; prs: number };
const quoteList = (xs: string[], and: string) => (xs.length <= 1 ? xs.map((x) => `«${x}»`).join("") : `${xs.slice(0, -1).map((x) => `«${x}»`).join(", ")} ${and} «${xs[xs.length - 1]}»`);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

export type HechoSummary = { total: number; today: boolean; from: string; to: string; initiatives: number; fromPedido: number };

export const HECHO_WORDS = defineWords({
  es: {
    readDone: "lo hecho",
    readingDone: "Leyendo lo hecho",
    doneTitle: (project: string) => `Lo que pasó en ${project}`,
    summary: (s: HechoSummary) =>
      [
        `${s.total === 1 ? "Un paso hecho" : `${s.total} pasos hechos`} ${s.today ? "en 14 días" : `del ${s.from} al ${s.to}`}.`,
        s.initiatives
          ? `${numEs(s.initiatives)} ${s.initiatives === 1 ? "iniciativa cerrada" : "iniciativas cerradas"}${s.fromPedido ? `; ${s.fromPedido === 1 ? "una nació" : `${numEs(s.fromPedido).toLowerCase()} nacieron`} de un pedido tuyo` : ""}.`
          : "Ninguna iniciativa cerrada.",
      ].join(" "),
    perDay: "Pasos hechos por día",
    perDayAria: (days: string) => `Pasos hechos por día: ${days}`,
    today: "HOY",
    closed: "Iniciativas cerradas",
    closedCount: (n: number) => `Iniciativas cerradas · ${n}`,
    noneClosed: "Ninguna en estos días.",
    steps: (n: number) => `${n} ${n === 1 ? "PASO" : "PASOS"}`,
    wasYourRequest: (idea: string) => `ERA TU PEDIDO ${idea}`,
    was: (idea: string) => `ERA ${idea}`,
    dayByDay: "Día por día",
    nothingLanded: "Nada aterrizó en estos días.",
    dayHead: (day: string, n: number) => `${day} · ${n} ${n === 1 ? "PASO" : "PASOS"}`,
    closedThatDay: (titles: string[]) => (titles.length === 1 ? `Se cerró «${titles[0]}». ` : `Se cerraron ${numEs(titles.length).toLowerCase()} iniciativas: ${titles.join(", ")}. `),
    more: (n: number) => ` y ${n} más`,
    prsMerged: (n: number) => ` ${n === 1 ? "Un PR fusionado." : `${numEs(n)} PRs fusionados.`}`,
    before: (day: string) => `Ver antes del ${day}`,
    backToLatest: "Volver a los últimos 14 días",
    // Board TodoHecho: «Tres pasos de «Citas en línea». Un PR fusionado.» · «Se cerró «X».» · «Un paso suelto.»
    daySentence: (d: HechoDia) => {
      const named = uniq(d.parents.filter((x): x is string => !!x));
      const loose = d.parents.some((x) => !x);
      const steps = d.n === 1 ? "Un paso" : `${numEs(d.n)} pasos`;
      const what = d.closed.length
        ? d.closed.length === 1
          ? `Se cerró «${d.closed[0]}».`
          : `Se cerraron ${numEs(d.closed.length).toLowerCase()} iniciativas: ${quoteList(d.closed, "y")}.`
        : !named.length
          ? `${steps} ${d.n === 1 ? "suelto" : "sueltos"}.`
          : `${steps} de ${quoteList(named, "y")}${loose ? (d.n === 1 ? "" : " y alguno suelto") : ""}.`;
      return [what, d.prs ? (d.prs === 1 ? "Un PR fusionado." : `${numEs(d.prs)} PRs fusionados.`) : ""].filter(Boolean).join(" ");
    },
    dayHead2: (day: string, n: number) => `${day} · ${n} ${n === 1 ? "paso" : "pasos"}`,
    todayWord: "Hoy",
    doneOn: (day: string) => `Hecho · ${day}`,
    stepsWord: (n: number) => `${n} ${n === 1 ? "paso" : "pasos"}`,
    yourRequest: "Era tu pedido",
    back: "Todo",
    perDayToday: "Hoy",
  },
  en: {
    readDone: "what was done",
    readingDone: "Reading what was done",
    doneTitle: (project: string) => `What happened in ${project}`,
    summary: (s: HechoSummary) =>
      [
        `${s.total === 1 ? "One step done" : `${s.total} steps done`} ${s.today ? "in 14 days" : `from ${s.from} to ${s.to}`}.`,
        s.initiatives
          ? `${numEn(s.initiatives)} ${s.initiatives === 1 ? "initiative closed" : "initiatives closed"}${s.fromPedido ? `; ${s.fromPedido === 1 ? "one came" : `${numEn(s.fromPedido).toLowerCase()} came`} from a request of yours` : ""}.`
          : "No initiatives closed.",
      ].join(" "),
    perDay: "Steps done per day",
    perDayAria: (days: string) => `Steps done per day: ${days}`,
    today: "TODAY",
    closed: "Closed initiatives",
    closedCount: (n: number) => `Closed initiatives · ${n}`,
    noneClosed: "None in these days.",
    steps: (n: number) => `${n} ${n === 1 ? "STEP" : "STEPS"}`,
    wasYourRequest: (idea: string) => `WAS YOUR REQUEST ${idea}`,
    was: (idea: string) => `WAS ${idea}`,
    dayByDay: "Day by day",
    nothingLanded: "Nothing landed in these days.",
    dayHead: (day: string, n: number) => `${day} · ${n} ${n === 1 ? "STEP" : "STEPS"}`,
    closedThatDay: (titles: string[]) => (titles.length === 1 ? `«${titles[0]}» was closed. ` : `${numEn(titles.length)} initiatives were closed: ${titles.join(", ")}. `),
    more: (n: number) => ` and ${n} more`,
    prsMerged: (n: number) => ` ${n === 1 ? "One PR merged." : `${numEn(n)} PRs merged.`}`,
    before: (day: string) => `Show before ${day}`,
    backToLatest: "Back to the last 14 days",
    daySentence: (d: HechoDia) => {
      const named = uniq(d.parents.filter((x): x is string => !!x));
      const loose = d.parents.some((x) => !x);
      const steps = d.n === 1 ? "One step" : `${numEn(d.n)} steps`;
      const what = d.closed.length
        ? d.closed.length === 1
          ? `«${d.closed[0]}» was closed.`
          : `${numEn(d.closed.length)} initiatives were closed: ${quoteList(d.closed, "and")}.`
        : !named.length
          ? `${steps}, loose.`
          : `${steps} of ${quoteList(named, "and")}${loose && d.n > 1 ? " and some loose" : ""}.`;
      return [what, d.prs ? (d.prs === 1 ? "One PR merged." : `${numEn(d.prs)} PRs merged.`) : ""].filter(Boolean).join(" ");
    },
    dayHead2: (day: string, n: number) => `${day} · ${n} ${n === 1 ? "step" : "steps"}`,
    todayWord: "Today",
    doneOn: (day: string) => `Done · ${day}`,
    stepsWord: (n: number) => `${n} ${n === 1 ? "step" : "steps"}`,
    yourRequest: "Was your request",
    back: "Todo",
    perDayToday: "Today",
  },
});
