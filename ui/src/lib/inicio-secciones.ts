// How Inicio is laid out, by how far the company is (GET /api/guia and the projects listed), and which of its sections
// show. A section that would only show an empty shell waits until it has something to say. The city is not here: it is
// Inicio's face and always shows, asleep until its first tower. Pure: the page (ui/src/pages/home.tsx) passes the
// counts in.
import { pasosDe, tarjetaDe, type GuiaRead } from "./primera-entrega.js";
import type { Machine } from "./types.js";

/**
 * bienvenida: no project yet. The first-delivery guide leads the page: it is the one thing to do.
 * arranque: a project, the guide's first task not sent yet. The page is the usual one and the guide is one line on top.
 * normal: the guide is done (or gone). Unknown (no reading) counts as normal, so a failed /api/guia never hides an
 * established owner's page.
 */
export type Modo = "bienvenida" | "arranque" | "normal";

export function modoDe(r: GuiaRead | null | undefined, proyectos: number): Modo {
  if (!r || !r.visible) return "normal";
  if (proyectos === 0) return "bienvenida";
  return tarjetaDe(pasosDe(r)).enAsistente && r.proyecto ? "arranque" : "normal";
}

/** The machine holds something worth a look: a port, a database, worktrees on disk, or a finding. */
export function maquinaEnUso(m: Machine | null | undefined, servidores: number): boolean {
  if (!m) return false;
  const t = m.totals;
  return servidores > 0 || t.databases > 0 || t.worktree_kb > 0 || t.orphan > 0 || t.stale > 0 || m.findings.length > 0;
}

/** maquina: the block that holds the projects; cifrasMaquina: its own figures in that block's header. */
export type Secciones = { metas: boolean; maquina: boolean; cifrasMaquina: boolean };

export function seccionesDe(i: {
  modo: Modo;
  /** Projects listed on Inicio. */
  proyectos: number;
  /** Company goals; null while unknown. */
  metas: number | null;
  maquinaEnUso: boolean;
}): Secciones {
  return {
    // Goals come with the first project (with their empty state and button), or before it once there is one: the
    // welcome page is the guide and nothing that competes with it.
    metas: (i.metas ?? 0) > 0 || i.modo !== "bienvenida",
    // La máquina holds the projects, so it shows with the first one.
    maquina: i.proyectos > 0,
    // Its figures (databases, worktrees) only once it holds something: a row of zeros says nothing.
    cifrasMaquina: i.maquinaEnUso,
  };
}
