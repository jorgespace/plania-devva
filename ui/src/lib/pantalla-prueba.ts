// PLA-271 (guided test): the proof a delivery card shows on the new screen's Te toca, from the same read Compañía's
// delivery card uses (El Probador's photos, the delivery's test copy). The card showed only Aceptar and Pedir cambios, so
// a change was accepted without being seen. Screen only: the server imports lib/pantalla.ts, never this file (it reads
// lib/probador.ts, which the server does not compile). Words: lib/pantalla-words.ts.
import type { ProbadorRead } from "./api";
import type { Foto } from "./fotos-cambio.js";
import { getLanguage, words, type Language } from "./i18n.js";
import { ownerLine } from "./pantalla.js";
import { PANTALLA_WORDS } from "./pantalla-words.js";

/** What the delivery's read says (GET /api/projects/:slug/probador/:key), as much as the card needs. */
export type ProofRead = { mira?: readonly Foto[] | null; entrega: ProbadorRead["entrega"] };
export type ProofView = {
  // PLA-I109-3: the first photo of the change at desktop width, framed on the part that changed.
  foto: Foto | null;
  label: string | null;
  // The link that opens the photos of the change, on Compañía's card.
  see: string | null;
  // The delivery's test copy, when it is up.
  live: { url: string; label: string } | null;
};

/** The first photo of the change when there is one, «Pruébala en vivo» when the test copy is up; nothing otherwise. */
export function deliveryProof(r: ProofRead | null | undefined, language: Language = getLanguage()): ProofView {
  const w = words(PANTALLA_WORDS, language);
  const fotos = r?.mira ?? [];
  const foto = fotos.find((f) => f.viewport === "desktop") ?? fotos[0] ?? null;
  const url = r?.entrega?.phase === "live" ? r.entrega.url : null;
  return {
    foto,
    label: foto ? ownerLine(foto.label) : null,
    see: foto ? w.seePhotos : null,
    live: url ? { url, label: w.tryLive } : null,
  };
}
