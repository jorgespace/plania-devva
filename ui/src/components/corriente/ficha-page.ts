// PLA-I94 (PLA-IDEA44): what every page of the initiative ficha receives. ficha.tsx builds one FichaPageProps and hands it
// to the page the rail has open: Resumen (ficha-resumen.tsx, with the timeline from ficha-tiempo.tsx), the stops
// (ficha-paradas.tsx), a step (ficha-paso.tsx), Historial (ficha-historial.tsx) and Docs (ficha-paso.tsx). Types only, so
// the pages and ficha.tsx can import each other's shapes without a cycle at run time.
import type { ReactNode } from "react";
import type { Decision, IdeaDetail, OrgProject } from "@/lib/api";
import type { PageId, Riel } from "@/lib/ficha-riel";
import type { CorrienteActs } from "./acts";
import type { FichaLinks } from "./ficha";
import type { PageHead } from "./ficha-riel";

/** What a page may ask for when it opens another one: a photo of a step, Historial with the machines shown. */
export type PageHint = { foto?: number; machines?: boolean };
export type PageHeadProps = Parameters<typeof PageHead>[0];

export type FichaPageProps = {
  p: OrgProject;
  /** The ficha's read: the idea the initiative came from (stops, docs, decisions, trail) and d.built, the initiative. */
  d: IdeaDetail;
  riel: Riel;
  page: PageId;
  /** Open another page of the ficha (the rail follows). */
  go: (id: PageId, hint?: PageHint) => void;
  /** What the last go() asked for; cleared on the next one. */
  hint: PageHint;
  acts: CorrienteActs;
  decisions: Decision[];
  links: FichaLinks;
  now: number;
  timeZone?: string;
  /** Below 1400×760: the smaller layout (rail 236, tighter pads, fewer extras). */
  compact: boolean;
  /** A time as the rail writes it: HH:MM today, a day and a time otherwise. */
  fmt: (iso: string) => string;
  /** The page's head (eyebrow, title, chip, doc link, previous/next arrows), already wired to the rail's order. */
  head: (title: string, extra?: Partial<PageHeadProps>) => ReactNode;
  /** The pre-I94 content, for what a page does not draw itself yet (the old delivery, Ahora and the trail). */
  legacy: { delivery: ReactNode; ahora: ReactNode; trail: ReactNode };
};

/** PLA-I94-6: an image whose file is gone (a frame drawn on another machine, a photo pass cleaned up) leaves its dark
 *  tile instead of the browser's broken-image icon. */
export const hideBroken = (e: { currentTarget: HTMLImageElement }) => {
  e.currentTarget.dataset.broken = "1";
};
