// PLA-I82-21 (guided test 4): with four runs live, «Todo» stayed an empty skeleton and the inbox, the stream's projects
// and the logos were read about 52 times in 30 s. Every live change invalidated half a dozen queries at once, and an
// invalidation cancels a fetch still in flight: a read slower than the gap between two changes never finished.
// Now a change only names the queries it touches; they are gathered and refreshed once per window (one second), and a
// refresh never cancels a read already on its way. Pure; lib/live.tsx wires it to the query client.
// PLA-I82-20: the queries an owner's action must read again (afterAction), so the open view shows its result.
// No "@/" imports: tests read lib files with node directly.

export type QueryKey = readonly unknown[];
export type LiveChange = { type: "task" | "project" | "decision" | "footprint"; project: string; key?: string };

/** At most one refresh per query per this many milliseconds while changes keep arriving. */
export const REFRESH_MS = 1000;

/** The queries a live change touches. Prefix keys: ["project", slug] also refreshes ["project", slug, …]. */
export function liveKeys(e: LiveChange): QueryKey[] {
  const keys: QueryKey[] = [["projects"], ["goals"], ["project", e.project], ["inbox"], ["company"], ["digest"], ["company-ficha", e.project]];
  // The machine job and register/release_footprint tell every screen the inventory changed.
  if (e.type === "footprint") keys.push(["machine"]);
  // PLA-I66-1: a project logo may have changed (a new version found in its repo).
  if (e.type === "project") keys.push(["logos"], ["marca", e.project]);
  // PLA-273: a release merged, shipped or recorded is a project-wide event: the Panel's production stop and
  // Despliegue read Camino, and the project page its own read; neither changed until a reload.
  if (e.type === "project" && e.project) keys.push(["camino", e.project], ["company-project", e.project]);
  // The open step or idea reads again when it is the one that changed.
  if (e.key) keys.push(["task", e.project, e.key], ["idea", e.project, e.key]);
  return keys;
}

export type Timer = { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void };
const REAL: Timer = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** Gathers query keys and refreshes each once per window. The first change of a burst starts the window; changes that
 *  arrive inside it are folded in; the window's end refreshes every key it gathered, once. */
export function createRefresher(invalidate: (key: QueryKey) => void, ms = REFRESH_MS, timer: Timer = REAL) {
  const pending = new Map<string, QueryKey>();
  let handle: unknown = null;
  const flush = () => {
    handle = null;
    const keys = [...pending.values()];
    pending.clear();
    for (const k of keys) invalidate(k);
  };
  return {
    add(keys: QueryKey[]) {
      for (const k of keys) pending.set(JSON.stringify(k), k);
      if (handle === null) handle = timer.set(flush, ms);
    },
    /** Refreshes what is gathered now (a reconnect catches up at once). */
    flush() {
      if (handle !== null) timer.clear(handle);
      flush();
    },
    cancel() {
      if (handle !== null) timer.clear(handle);
      handle = null;
      pending.clear();
    },
  };
}

// ---- PLA-I82-20: what an owner's action reads again

export type OwnerAction = "motores" | "a-lista" | "aceptar" | "publicar" | "empezar" | "despliegue";

/** The queries the open view reads after one of the owner's actions; each is refreshed right away (not throttled). */
export function afterAction(action: OwnerAction, slug: string, key?: string): QueryKey[] {
  const base: QueryKey[] = [["company"], ["projects"], ["project", slug], ["company-ficha", slug]];
  switch (action) {
    // The seats' motors are in the company read and the project page's read.
    case "motores":
      return [...base, ["company-project", slug], ["equipo", slug], ["puesto", slug]];
    // The step's card, the list and the Panel all said «Está en Backlog» until a reload.
    case "a-lista":
      return [...base, ...(key ? [["task", slug, key] as QueryKey, ["idea", slug] as QueryKey] : [["task", slug] as QueryKey])];
    // PLA-301: the initiative started: its steps' turns change everywhere they show.
    case "empezar":
      return [...base, ["task", slug], ["idea", slug], ["panel-pulso", slug]];
    // An accepted delivery leaves Te toca, the step moves on, the Panel's counts change.
    case "aceptar":
      return [...base, ["inbox"], ["digest"], ["task", slug], ["idea", slug], ["thread"], ["panel-pulso", slug]];
    // Published: nothing waits to be published, the Panel's production and Despliegue's history change.
    case "publicar":
      return [...base, ["inbox"], ["digest"], ["release"], ["camino", slug], ["panel-pulso", slug], ["task", slug], ["idea", slug]];
    // PLA-329: a change applied in Despliegue (who migrates production, its database) moves what Publicar and Te toca
    // say; the sheet kept «Falta un dato» until a reload while the live stream was down. Camino's own read is set by
    // the apply itself, so it is not read again here.
    case "despliegue":
      return [...base, ["inbox"], ["digest"], ["release"], ["company-project", slug], ["panel-pulso", slug]];
  }
}

/** Reads again, right away, what the open view shows after one of the owner's actions. Resolves once those reads
 *  are done, so a caller that awaits it shows the new state, never the old one. */
export function refreshAfter(
  client: { invalidateQueries: (filters: { queryKey: QueryKey }) => Promise<unknown> },
  action: OwnerAction,
  slug: string,
  key?: string,
): Promise<unknown> {
  return Promise.all(afterAction(action, slug, key).map((queryKey) => client.invalidateQueries({ queryKey })));
}
