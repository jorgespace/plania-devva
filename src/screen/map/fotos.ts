// PLA-I114-4: «Tomar fotos» from the Mapa. The map's photos only ever came as a by-product (the test copy's few pages,
// a builder's looks, El Probador), so most screens of a read map had none and nothing could ask for them. Here the
// owner asks: Plania starts (or reuses) the project's test copy and photographs, at desktop size, the screens of the
// map that have no photo yet (or the ones named), one pass per project at a time, in the background. The stills are
// ordinary capture_stills (side null, desktop), so mapPhotos (photos.ts) shows them with nothing else to change.
//
// A route is a pattern; a photo needs a real address. A fixed route is its own address (route groups dropped). A route
// with a value (/listas/[id]) takes a real address seen in an earlier still of the project. PLA-I115-1: when none was
// ever seen, Plania looks for one itself: it photographs the pages that lead there (the map's links, then the route's
// parent), takes the first link on them that fits the route, and photographs that, in rounds, so /[ceremonia]/boleta
// uses the ceremony found the round before. Only a route no page led to stays in needExample. An address typed for
// one screen (`path`) is kept for agents.
import { hostname } from "node:os";
import type { Db } from "../../db/client.js";
import type { Ctx } from "../../mcp/tx.js";
import { ST } from "../../state/status.js";
import { readerOf } from "../../store/port.js";
import { rolesOf, type CaptureSettings } from "../../captures/settings.js";
import { defineWords, say } from "../../words.js";
import { runCapture, type CaptureInput, type CaptureSummary, type ViewPage } from "../../captures/run.js";
import { encender, liveCopyOf, pruebaOf } from "../../captures/prueba.js";
import { isSignIn, routePattern } from "./photos.js";
import { mapRead } from "./store.js";
import type { MapaFotos } from "../../../ui/src/lib/mapa.js";

/** The route as an address when it has no value in it: route groups dropped; null when a value is needed. */
export function fixedPath(route: string): string | null {
  const parts = route.split("/").filter(Boolean).filter((s) => !/^\(.*\)$/.test(s));
  if (parts.some((s) => /^\[.*\]$/.test(s) || s.startsWith(":") || s === "*")) return null;
  return `/${parts.join("/")}`;
}

const pathOf = (p: string | null): string | null => {
  if (!p) return null;
  try {
    return new URL(p, "http://x").pathname;
  } catch {
    return null;
  }
};

/** Each route's address: itself when fixed, else the first seen address it matches (fixed routes claim theirs first,
 *  as mapPhotos does, so /producto/nuevo is never taken for /producto/[id]); null when none fits. */
export function resolvePaths(routes: string[], seen: string[], allRoutes: string[] = routes): Map<string, string | null> {
  const fixed = new Set(allRoutes.map(fixedPath).filter((x): x is string => x !== null));
  const out = new Map<string, string | null>();
  for (const r of routes) {
    const own = fixedPath(r);
    if (own !== null) {
      out.set(r, own);
      continue;
    }
    const re = routePattern(r);
    out.set(r, seen.find((p) => re.test(p) && !fixed.has(p)) ?? null);
  }
  return out;
}

/** PLA-I114-5: the screens a visitor opens signed out (sign in, sign up, the auth callback, a forgotten password). */
const SIGN_IN = /^(login|log-in|signin|sign-in|signup|sign-up|entrar|ingresar|acceder|registro|registrarse|register|oauth|auth|callback|olvide|forgot|reset|recuperar)$/i;
export const signedOut = (route: string): boolean => route.split("/").filter(Boolean).filter((x) => !/^\(.*\)$/.test(x)).some((x) => SIGN_IN.test(x));

/**
 * A view per screen: key and label from the route, so the stills say which screen they are. PLA-I114-5: signed in
 * like the project's own pages (the test user; the account of a role when the route starts with it, /admin → admin),
 * signed out on the sign-in screens, and a not-found heading fails the photo.
 */
export const viewOf = (route: string, path: string, capture?: Pick<CaptureSettings, "session"> | null): ViewPage => {
  const v: ViewPage = {
    key: `mapa-${route.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "inicio"}`.slice(0, 40),
    label: route.slice(0, 60),
    path,
  };
  if (capture?.session && !signedOut(route)) {
    v.session = true;
    const first = route.split("/").filter(Boolean).find((x) => !/^\(.*\)$/.test(x))?.toLowerCase();
    const role = rolesOf(capture).find((r) => r === first);
    if (role) v.as = role;
  }
  v.not_found_heading = true;
  // PLA-383: a loading screen is not the screen; kept as its photo, it was never taken again.
  v.must_load = true;
  return v;
};

// What a failed pass says on the Mapa (MapaFotos.error), and PLA-I115-3 the ticket a pass files for missing test data.
const FOTOS_WORDS = defineWords({
  es: {
    noStart: "La copia de prueba no arrancó.",
    tooSlow: "La copia de prueba tardó demasiado en arrancar.",
    datosTitle: "Datos de prueba para fotografiar las pantallas que faltan en el Mapa",
    datosSummary: (n: number) => `${n === 1 ? "1 pantalla no tiene" : `${n} pantallas no tienen`} foto: en la copia de prueba ningún enlace lleva a una dirección real de ${n === 1 ? "ella" : "ellas"}.`,
    datosScope: (routes: string[]) =>
      [
        "Plania's Mapa photographs each screen on the project's test copy. A screen whose address has a value (an id, a token) is photographed at a real address that a link on another screen leads to. For these screens, no page of the test copy links to one, so they have no photo:",
        "",
        ...routes.map((r) => `- \`${r}\``),
        "",
        "Add fake rows to the project's test data (the seed the test copy runs, settings.capture.database.seed_command) so the test user sees a link to each of these screens: the records they show, with ids and tokens derived from a fixed prefix. Test data only, on the local database; never production data.",
      ].join("\n"),
    datosCheck1: "Each listed screen opens on the test copy, signed in as the test user, through a link on another screen",
    datosCheck2: "The seed stays safe to run twice",
  },
  en: {
    noStart: "The test copy did not start.",
    tooSlow: "The test copy took too long to start.",
    datosTitle: "Test data to photograph the screens missing from the Map",
    datosSummary: (n: number) => `${n === 1 ? "1 screen has" : `${n} screens have`} no photo: on the test copy no link leads to a real address of ${n === 1 ? "it" : "them"}.`,
    datosScope: (routes: string[]) =>
      [
        "Plania's Mapa photographs each screen on the project's test copy. A screen whose address has a value (an id, a token) is photographed at a real address that a link on another screen leads to. For these screens, no page of the test copy links to one, so they have no photo:",
        "",
        ...routes.map((r) => `- \`${r}\``),
        "",
        "Add fake rows to the project's test data (the seed the test copy runs, settings.capture.database.seed_command) so the test user sees a link to each of these screens: the records they show, with ids and tokens derived from a fixed prefix. Test data only, on the local database; never production data.",
      ].join("\n"),
    datosCheck1: "Each listed screen opens on the test copy, signed in as the test user, through a link on another screen",
    datosCheck2: "The seed stays safe to run twice",
  },
});

const DATOS_CTX = (): Ctx => ({ actor: { agent: "plania", session_id: "mapa-fotos", machine: hostname() }, system: true, tool: "mapa.fotos" });

/**
 * PLA-I115-3: the screens no link led to need test data, not the owner. Plania files one ticket in the project asking to
 * add it (Ready, so the project's builder takes it), and none again while that one is open. True when one is open now.
 */
export async function askTestData(db: Db, slug: string, routes: string[]): Promise<boolean> {
  if (!routes.length) return false;
  const w = say(FOTOS_WORDS);
  const r = readerOf(db);
  const p = await r.get("projects", { slug });
  if (!p) return false;
  const [last] = await r.find("tasks", { projectId: p.id, title: w.datosTitle }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  if (last && last.status !== ST.done && last.status !== ST.wontDo) return true;
  const { createTask } = await import("../../mcp/writes.js");
  await createTask(
    db,
    { project: slug, title: w.datosTitle, summary: w.datosSummary(routes.length), scope: w.datosScope(routes), work_type: "code", origin: "discovered", status: ST.ready, checks: [w.datosCheck1, w.datosCheck2] } as never,
    DATOS_CTX(),
  );
  return true;
}

export type FotosDeps = {
  capture?: (db: Db, input: CaptureInput) => Promise<CaptureSummary>;
  /** The live copy to shoot, or null; started on demand with start. */
  live?: (slug: string) => ReturnType<typeof liveCopyOf>;
  start?: (db: Db, slug: string) => Promise<{ phase: string; error: string | null }>;
  phase?: (slug: string) => { phase: string; error: string | null } | null;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** How long a copy may take to come up before the pass gives up. */
  startMs?: number;
};

let deps: FotosDeps = {};
/** Tests inject the copy and the capture. @internal */
export function setFotosDeps(d: FotosDeps): void {
  deps = d;
}

const passes = new Map<string, MapaFotos>();
const running = new Map<string, Promise<void>>();

/** The project's photo pass, as the Mapa reads it; null when none ran since Plania started. */
export const fotosOf = (slug: string): MapaFotos | null => passes.get(slug) ?? null;

/** Waits for the background pass (tests). @internal */
export async function fotosSettled(slug: string): Promise<void> {
  await running.get(slug);
}

/** Tests: forget every pass. @internal */
export function resetFotos(): void {
  passes.clear();
  running.clear();
  deps = {};
}

export type TakeAsk = { routes?: string[]; route?: string; path?: string };
export type TakeAnswer = { ok: true; fotos: MapaFotos } | { ok: false; error: "PROJECT_NOT_FOUND" | "MAP_NOT_READ" | "PHOTOS_RUNNING" | "NOTHING_TO_TAKE" | "PATH_NOT_ROUTE"; fotos?: MapaFotos | null };

/** PLA-I115-1: how many rounds a pass may take to follow links (a value route behind another one). */
const MAX_ROUNDS = 4;

/**
 * PLA-I115-1: the screens to open to find a real address for a route with a value: those whose links point at it (the
 * map's), then its nearest ancestor that is a screen (/quinielas for /quinielas/[ceremonia]). Never the route itself.
 */
export function sourcesOf(route: string, all: string[], links: { from: string; to: string }[]): string[] {
  const known = new Set(all);
  const out = links.filter((l) => l.to === route && l.from !== route && known.has(l.from)).map((l) => l.from);
  const segs = route.split("/").filter(Boolean);
  for (let n = segs.length - 1; n >= 0; n--) {
    const up = n ? `/${segs.slice(0, n).join("/")}` : "/";
    if (known.has(up)) {
      out.push(up);
      break;
    }
  }
  return [...new Set(out)];
}

/** PLA-I115-1: the first link that fits the route and is not another screen's fixed address. */
export function addressFrom(route: string, links: Iterable<string>, fixed: Set<string>): string | null {
  const re = routePattern(route);
  for (const l of links) {
    const p = l.length > 1 ? l.replace(/\/+$/, "") : l;
    if (re.test(p) && !fixed.has(p)) return p;
  }
  return null;
}

type Shot = { route: string; view: ViewPage; counts: boolean };

/**
 * Starts a pass: route + path (an address typed for one screen), routes (these screens, photo or not), or nothing
 * (every screen without a photo). Answers at once; the pass goes on in the background.
 */
export async function takeMapPhotos(db: Db, slug: string, ask: TakeAsk = {}): Promise<TakeAnswer> {
  const had = passes.get(slug);
  if (had?.state === "taking") return { ok: false, error: "PHOTOS_RUNNING", fotos: had };
  const m = await mapRead(db, slug);
  if (!m) return { ok: false, error: "PROJECT_NOT_FOUND" };
  if (!m.read || m.read.status !== "ok") return { ok: false, error: "MAP_NOT_READ" };
  const all = m.read.screens.map((s) => s.route);
  const links = m.read.links ?? [];
  const known = new Set(all);
  let wanted: string[];
  const typed = new Map<string, string>();
  if (ask.route) {
    if (!known.has(ask.route)) return { ok: false, error: "NOTHING_TO_TAKE" };
    if (ask.path) {
      const p = pathOf(ask.path.trim());
      if (!p || !routePattern(ask.route).test(p)) return { ok: false, error: "PATH_NOT_ROUTE" };
      typed.set(ask.route, p);
    }
    wanted = [ask.route];
  } else if (ask.routes?.length) wanted = ask.routes.filter((r) => known.has(r));
  // PLA-I114-7: a screen that only leads elsewhere has nothing of its own to photograph.
  else wanted = all.filter((r) => !m.read!.photos?.[r] && !m.read!.redirects?.[r]);
  if (!wanted.length) return { ok: false, error: "NOTHING_TO_TAKE" };

  const p = await readerOf(db).get("projects", { slug });
  const rows = await readerOf(db).find("captureStills", { projectId: p!.id, status: "ok" });
  const seen = [...new Set(rows.flatMap((r) => [pathOf(r.path), pathOf(r.url)]).filter((x): x is string => !!x))];
  // Every screen's address as far as known now: the sources of a search may be screens that already have a photo.
  const paths = resolvePaths(all, seen, all);
  for (const [r, path] of typed) paths.set(r, path);
  const capture = p!.settings.capture;
  const shots: Shot[] = wanted.flatMap((r) => (paths.get(r) ? [{ route: r, view: viewOf(r, paths.get(r)!, capture), counts: true }] : []));
  // PLA-I115-1: a value route with no address is searched for when some page may lead there, else it needs one.
  const missing = wanted.filter((r) => !paths.get(r));
  // A source helps when its address is known, or when it is itself searched for in this pass (a chain).
  const visited = new Set<string>();
  const reachable = (r: string): boolean => {
    if (visited.has(r)) return false;
    visited.add(r);
    const ok = sourcesOf(r, all, links).some((s) => !!paths.get(s) || (missing.includes(s) && reachable(s)));
    visited.delete(r);
    return ok;
  };
  const searching = missing.filter((r) => reachable(r));
  const needExample = missing.filter((r) => !searching.includes(r));
  const now = deps.now ?? Date.now;
  const pass: MapaFotos = { state: shots.length || searching.length ? "taking" : "done", asked: wanted.length, total: shots.length, taken: 0, failed: 0, needExample, searching, error: null, startedAt: new Date(now()).toISOString(), endedAt: shots.length || searching.length ? null : new Date(now()).toISOString(), failedRoutes: [], failedWhy: {}, redirected: 0 };
  passes.set(slug, pass);
  if (pass.state === "done" && needExample.length) pass.datosPedidos = await askTestData(db, slug, needExample).catch(() => false);
  if (pass.state === "taking") {
    const work = shoot(db, slug, { shots, searching, paths, all, links, capture }, pass).catch((e) => {
      pass.state = "failed";
      pass.error = e instanceof Error ? e.message.split("\n")[0]!.slice(0, 300) : String(e);
      pass.endedAt = new Date(now()).toISOString();
    });
    running.set(slug, work);
  }
  return { ok: true, fotos: pass };
}

const ACTOR = { agent: "plania", session_id: "mapa-fotos", machine: hostname() };

type Plan = { shots: Shot[]; searching: string[]; paths: Map<string, string | null>; all: string[]; links: { from: string; to: string }[]; capture: CaptureSettings | null | undefined };

async function shoot(db: Db, slug: string, plan: Plan, pass: MapaFotos): Promise<void> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const live = deps.live ?? liveCopyOf;
  const phase = deps.phase ?? ((s: string) => pruebaOf(s));
  // The test copy: the one up, else started now (without its own stills) and waited for.
  let copy = live(slug);
  if (!copy) {
    const r = await (deps.start ?? ((d, s) => encender(d, s, { stills: false })))(db, slug);
    const until = now() + (deps.startMs ?? 6 * 60_000);
    let ph: { phase: string; error: string | null } | null = r;
    while (!copy && now() < until) {
      if (ph?.phase === "failed" || ph?.phase === "unavailable") throw new Error(ph.error ?? say(FOTOS_WORDS).noStart);
      await sleep(2000);
      copy = live(slug);
      ph = phase(slug);
    }
    if (!copy) throw new Error(say(FOTOS_WORDS).tooSlow);
  }
  const { paths, all, links, capture } = plan;
  const fixed = new Set(all.map(fixedPath).filter((x): x is string => x !== null));
  const pending = new Set(plan.searching);
  const opened = new Set<string>(); // routes photographed in this pass
  const found: string[] = []; // links seen on this pass's good photos
  // Pages to open only for their links: the sources of what is still pending, at a known address, not opened yet.
  const sourceShots = (): Shot[] => {
    const out = new Map<string, Shot>();
    for (const r of pending)
      for (const s of sourcesOf(r, all, links)) {
        const at = paths.get(s);
        if (at && !opened.has(s) && !out.has(s)) out.set(s, { route: s, view: viewOf(s, at, capture), counts: false });
      }
    return [...out.values()];
  };
  let round: Shot[] = [...plan.shots];
  const taking = new Set(round.map((x) => x.route));
  round.push(...sourceShots().filter((x) => !taking.has(x.route)));
  let failedRoutes: string[] = [];
  for (let n = 0; n < MAX_ROUNDS && round.length; n++) {
    for (const x of round) opened.add(x.route);
    const views = round.map((x) => x.view);
    const out = await (deps.capture ?? runCapture)(db, { project: slug, checkout: copy.checkout, base_url: copy.base_url, branch: copy.branch, env: copy.env, views, viewports: ["desktop"], actor: ACTOR });
    const byKey = new Map(out.stills.map((x) => [x.page, x]));
    for (const x of out.stills) if (x.status === "ok") found.push(...(x.links ?? []));
    // Only the screens the pass was asked for count; a page opened for its links is not one of them.
    const counted = round.filter((x) => x.counts);
    // PLA-I114-7: a photo that landed on another page (not a sign-in screen) is a screen that only leads there.
    const leads = (x: (typeof out.stills)[number]) => {
      const to = x.wrong && x.url ? pathOf(x.url) : null;
      return !!to && !isSignIn(to);
    };
    let redirected = 0;
    for (const x of counted) {
      const got = byKey.get(x.view.key);
      if (!got) continue;
      if (got.status === "ok") pass.taken++;
      else if (leads(got)) redirected++;
      else {
        pass.failed++;
        failedRoutes.push(x.route);
        // PLA-I114-6: each failed screen's reason, as the capture gave it, so the Mapa can say why.
        pass.failedWhy![x.route] = (got.error ?? "").slice(0, 300);
      }
    }
    pass.redirected = (pass.redirected ?? 0) + redirected;
    pass.failedRoutes = failedRoutes;
    // What the links found: the next round photographs those screens, then opens the sources still pending.
    const next: Shot[] = [];
    for (const r of pending) {
      const at = addressFrom(r, found, fixed);
      if (!at) continue;
      paths.set(r, at);
      pending.delete(r);
      next.push({ route: r, view: viewOf(r, at, capture), counts: true });
    }
    pass.total += next.length;
    pass.searching = [...pending];
    const nextRoutes = new Set(next.map((x) => x.route));
    round = [...next, ...sourceShots().filter((x) => !nextRoutes.has(x.route))];
  }
  failedRoutes = [...new Set(failedRoutes)];
  pass.failedRoutes = failedRoutes;
  pass.needExample = [...pass.needExample, ...pending];
  pass.searching = [];
  // PLA-I115-3: what no link led to is asked of the project's test data, by Plania, never of the owner.
  if (pass.needExample.length) pass.datosPedidos = await askTestData(db, slug, pass.needExample).catch(() => false);
  pass.state = "done";
  pass.endedAt = new Date(now()).toISOString();
}
