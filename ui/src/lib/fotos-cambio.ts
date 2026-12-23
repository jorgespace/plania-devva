// PLA-I109: «Fotos del cambio», the pure part. A delivery shows the builder's own photos of its delivered commit (look
// stills), one per view and size, each framed on the part of the page that changed. No before, no comparison. The
// component (components/corriente/fotos-cambio.tsx) draws what these return; test/i109-fotos-cambio.test.ts feeds
// them plain objects.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type Width = "desktop" | "phone";
/** The part of the page the change is in, in CSS pixels of the whole-page photo. */
export type Parte = { x: number; y: number; w: number; h: number };
/** One photo of the change, as the server sends it (probadorRead fotos, the module review, the reel). */
export type Foto = {
  id: string;
  key: string; // the view's key
  label: string;
  path: string;
  viewport: string;
  image_url: string;
  width: number | null; // CSS pixels of the whole-page photo
  height: number | null;
  part: Parte | null;
  current: boolean;
  /** The step it shows, when the photos of several steps are drawn together (the final review). */
  step?: { key: string; title: string; frase: string | null } | null;
};
/** One page of the gallery: its photos, every step's, in step order. */
export type Pagina = { key: string; label: string; path: string; fotos: Foto[] };

export const FOTOS_CAMBIO_WORDS = defineWords({
  es: {
    title: "Fotos del cambio",
    desktop: "Escritorio",
    phone: "Teléfono",
    stale: "de antes del último cambio",
    grande: "Ver grande",
    cerrar: "Cerrar",
    pages: "Pantallas",
    size: "Tamaño",
    cargando: "Cargando la foto…",
    alt: (label: string, size: string) => `${label}, ${size}`,
    noSize: (size: string) => `Sin foto en ${size.toLowerCase()}.`,
    whole: "La página entera; la parte que cambió va marcada.",
    count: (n: number) => (n === 1 ? "1 foto" : `${n} fotos`),
    antes: (n: number) => (n === 1 ? "Ver 1 foto de antes del último cambio" : `Ver ${n} fotos de antes del último cambio`),
    sinPantalla: "Sin cambios en pantalla",
    sinPantallaPaso: (title: string) => `«${title}» no cambia ninguna pantalla: no hay foto que mirar.`,
    sinFotos: "Este paso cambia la pantalla pero no trae fotos.",
  },
  en: {
    title: "Pictures of the change",
    desktop: "Desktop",
    phone: "Phone",
    stale: "from before the last change",
    grande: "See it large",
    cerrar: "Close",
    pages: "Screens",
    size: "Size",
    cargando: "Loading the picture…",
    alt: (label: string, size: string) => `${label}, ${size}`,
    noSize: (size: string) => `No picture on ${size.toLowerCase()}.`,
    whole: "The whole page; the part that changed is marked.",
    count: (n: number) => (n === 1 ? "1 picture" : `${n} pictures`),
    antes: (n: number) => (n === 1 ? "See 1 picture from before the last change" : `See ${n} pictures from before the last change`),
    sinPantalla: "No change on a screen",
    sinPantallaPaso: (title: string) => `«${title}» changes no screen: there is no picture to look at.`,
    sinFotos: "This step changes the screen but brings no pictures.",
  },
});
export const fotosCambioWords = (language: Language = getLanguage()) => words(FOTOS_CAMBIO_WORDS, language);

const widthOf = (viewport: string): Width => (viewport === "phone" ? "phone" : "desktop");

/** The photos grouped by page, in the order they first appear (the server sends them in step order). Two photos of one
 *  page and size from different steps both stay: each step's part. */
export function paginasOf(fotos: readonly Foto[] | null | undefined): Pagina[] {
  const out: Pagina[] = [];
  for (const f of fotos ?? []) {
    let p = out.find((x) => x.key === f.key);
    if (!p) out.push((p = { key: f.key, label: f.label, path: f.path, fotos: [] }));
    p.fotos.push(f);
  }
  return out;
}

/** The sizes a page has photos at, desktop first. */
export const widthsOf = (p: Pagina): Width[] => (["desktop", "phone"] as const).filter((w) => p.fotos.some((f) => widthOf(f.viewport) === w));

/** The photos of one page at one size (one per step that photographed it). */
export const fotosAt = (p: Pagina, width: Width): Foto[] => p.fotos.filter((f) => widthOf(f.viewport) === width);

// How much page shows around the part, in CSS pixels, and the tallest window a thumbnail draws (as a share of the
// photo's width: a phone photo is narrow and tall, so it may show more height).
const PAD = 48;
const MAX_TALL: Record<Width, number> = { desktop: 0.75, phone: 2 };
const MIN_TALL: Record<Width, number> = { desktop: 0.3, phone: 0.8 };

/** The window of the whole-page photo a thumbnail shows, in CSS pixels from its top, and where the part sits inside it
 *  (fractions of the window, for the outline). A photo without a part, or without its size, shows its first screen
 *  fitted; never a crop of the top that hides the change. */
export type Ventana = { y0: number; y1: number; outline: { x: number; y: number; w: number; h: number } | null; whole: boolean };
export function ventanaOf(f: Pick<Foto, "width" | "height" | "part" | "viewport">): Ventana {
  const W = f.width ?? 0;
  const H = f.height ?? 0;
  if (!W || !H || !f.part) return { y0: 0, y1: H || W, outline: null, whole: true };
  const width = widthOf(f.viewport);
  const part = { x: Math.max(0, f.part.x), y: Math.min(Math.max(0, f.part.y), H), w: Math.max(1, f.part.w), h: Math.max(1, f.part.h) };
  const maxTall = Math.max(1, Math.round(W * MAX_TALL[width]));
  const minTall = Math.min(H, Math.round(W * MIN_TALL[width]));
  let y0 = Math.max(0, part.y - PAD);
  let y1 = Math.min(H, part.y + part.h + PAD);
  // A tall part shows from its top: the start of the change is what the owner reads first.
  if (y1 - y0 > maxTall) y1 = y0 + maxTall;
  if (y1 - y0 < minTall) {
    const grow = minTall - (y1 - y0);
    y0 = Math.max(0, y0 - Math.floor(grow / 2));
    y1 = Math.min(H, y0 + minTall);
    y0 = Math.max(0, y1 - minTall);
  }
  const tall = y1 - y0;
  const top = Math.max(part.y, y0);
  const bottom = Math.min(part.y + part.h, y1);
  const outline = bottom > top ? { x: part.x / W, y: (top - y0) / tall, w: Math.min(part.w, W - part.x) / W, h: (bottom - top) / tall } : null;
  return { y0, y1, outline, whole: false };
}

/** Where the large view scrolls to (CSS pixels of the photo, with a little room above the part). */
export const scrollTopOf = (f: Pick<Foto, "part">): number => (f.part ? Math.max(0, f.part.y - PAD) : 0);

/** A point tapped on a thumbnail (fractions of the window) as a point on the whole photo (fractions of the photo), so
 *  a pin lands where the owner tapped whatever the crop. */
export function puntoEnFoto(f: Pick<Foto, "width" | "height" | "part" | "viewport">, x: number, y: number): { x: number; y: number } {
  const v = ventanaOf(f);
  const H = f.height ?? 0;
  if (v.whole || !H) return { x, y };
  return { x, y: (v.y0 + y * (v.y1 - v.y0)) / H };
}

/** The line under a photo: the step's words when photos of several steps are drawn together, else nothing. */
export const captionOf = (f: Foto): string | null => f.step?.frase?.trim() || f.step?.title?.trim() || null;

/** The size word, for the size switch and the alt text. */
export const sizeWord = (width: Width, language: Language = getLanguage()): string => (width === "phone" ? fotosCambioWords(language).phone : fotosCambioWords(language).desktop);
export const altOf = (f: Foto, language: Language = getLanguage()): string => fotosCambioWords(language).alt(f.label, sizeWord(widthOf(f.viewport), language));
export const staleOf = (f: Foto, language: Language = getLanguage()): string | null => (f.current ? null : fotosCambioWords(language).stale);

/** PLA-I109-3: a release card's reel item as a photo of the change (desktop, current), so it is framed on its part. */
export const reelFoto = (x: { key: string; label: string; image_url: string; part?: Parte | null; width?: number | null; height?: number | null }): Foto => ({ id: `${x.key}-${x.label}`, key: x.key, label: x.label, path: "", viewport: "desktop", image_url: x.image_url, width: x.width ?? null, height: x.height ?? null, part: x.part ?? null, current: true });

/** PLA-I109-3: an initiative's steps as the server sends them (module review «fotos»). */
export type PasoCambio = { key: string; title: string; frase: string | null; se_ve: boolean | null; fotos: (Omit<Foto, "current" | "step"> & { old?: boolean })[] };
export type FotosDelCambio = { key: string; pasos: PasoCambio[] };

/** The initiative's one gallery: every step's photos, each carrying its step, in step order; and the steps that change
 * no screen, each said in one line (no photo frame). Null when there is nothing to show at all.
 * PLA-I121-1: once the owner asked for changes, the gallery holds only the photos taken since; the ones he already saw
 * go apart (antes), labeled. When nothing was photographed since, they stay in the gallery with their label. */
export function fotosDeIniciativa(f: FotosDelCambio | null | undefined): { fotos: Foto[]; antes: Foto[]; sinPantalla: { key: string; title: string }[] } | null {
  if (!f?.pasos.length) return null;
  const all: Foto[] = f.pasos.flatMap((p) => (p.se_ve === false ? [] : p.fotos.map(({ old, ...x }) => ({ ...x, current: !old, step: { key: p.key, title: p.title, frase: p.frase } }))));
  const nuevas = all.filter((x) => x.current);
  const fotos = nuevas.length ? nuevas : all;
  const antes = nuevas.length ? all.filter((x) => !x.current) : [];
  const sinPantalla = f.pasos.filter((p) => p.se_ve === false).map((p) => ({ key: p.key, title: p.title }));
  return fotos.length || sinPantalla.length ? { fotos, antes, sinPantalla } : null;
}
