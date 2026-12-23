// PLA-I114-3: «Pedir un cambio aquí» from a screen of the Mapa. It used to open the Pedir page with «En la pantalla
// «Inicio» (/): » typed in the box, which said little to someone who does not know the screen's name or address. Now
// it opens the project's floating Pedir, on the left so the Mapa stays in view, with a card for the screen (its photo,
// name and part, the address small) and an empty box. The request carries one closing line naming the screen and its
// address, and the screen's photo goes with it as a picture. Pure and tested without a browser.
import { ASK_MAX } from "./corriente.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

/** The screen a request is about: what the card shows and what the request carries. */
export type PedirAqui = {
  route: string;
  name: string;
  part: string;
  /** Where the part sits in the app, in words («En la barra de la app»). */
  where: string;
  /** The screen's latest photo, null when it has none. */
  photo: string | null;
};

export const PEDIR_AQUI_WORDS = defineWords({
  es: {
    eye: "El cambio es en",
    quitar: "Quitar",
    quitarAria: (name: string) => `Quitar la pantalla ${name} del pedido`,
    placeholder: (name: string) => `¿Qué quieres cambiar en ${name}?`,
    partLine: (part: string, where: string) => `Parte ${part} · ${where}`,
    photoGoes: "La foto de esta pantalla va con el pedido.",
    noPhoto: "Esta pantalla aún no tiene foto.",
    footer: (name: string, part: string, route: string) => `— Pantalla «${name}» (parte ${part}, dirección ${route}).`,
    photoName: (name: string) => `pantalla-${name}`,
  },
  en: {
    eye: "The change is on",
    quitar: "Remove",
    quitarAria: (name: string) => `Remove the screen ${name} from the request`,
    placeholder: (name: string) => `What do you want to change on ${name}?`,
    partLine: (part: string, where: string) => `Part ${part} · ${where}`,
    photoGoes: "This screen's photo goes with the request.",
    noPhoto: "This screen has no photo yet.",
    footer: (name: string, part: string, route: string) => `— Screen «${name}» (part ${part}, address ${route}).`,
    photoName: (name: string) => `screen-${name}`,
  },
});

export const pedirAquiWords = (language: Language = getLanguage()) => words(PEDIR_AQUI_WORDS, language);

/** The words that go: the owner's own, then a line naming the screen; never longer than a request may be. */
export function pedirAquiText(a: PedirAqui | null, text: string, language: Language = getLanguage()): string {
  const own = text.trim();
  if (!a) return own.slice(0, ASK_MAX);
  const foot = pedirAquiWords(language).footer(a.name, a.part, a.route);
  return `${own.slice(0, Math.max(0, ASK_MAX - foot.length - 2))}\n\n${foot}`;
}

/** The photo's file name when it goes with the request: the screen's name, safe for a file. */
export const pedirAquiFileName = (a: PedirAqui, type: string, language: Language = getLanguage()): string => {
  const ext = type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png";
  const base = pedirAquiWords(language)
    .photoName(a.name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "pantalla"}.${ext}`;
};
