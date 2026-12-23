// PLA-I110-3: each screen's latest photo for the Mapa door. Plania's stills (capture_stills) are taken by page path, not
// by screen: a still belongs to a screen when its path (or the URL it ended on) matches the screen's route, a value in
// the route ([id], :id, [...rest]) matching any word. The newest good desktop still of the test copy wins; a delivery's
// before/after pair and a builder's own look are left out (side is null for the plain ones).
import type { Db } from "../../db/client.js";
import { imageUrl } from "../../captures/store.js";
import { readerOf } from "../../store/port.js";
import type { MapaPhoto } from "../../../ui/src/lib/mapa.js";

/** The route as a pattern of whole paths: «/producto/[id]» matches «/producto/42», never «/producto». */
export function routePattern(route: string): RegExp {
  const parts = route
    .split("/")
    .filter(Boolean)
    .filter((s) => !/^\(.*\)$/.test(s)) // route groups add no word to the path
    .map((s) => (/^\[\[?\.\.\..*\]\]?$/.test(s) || s === "*" ? ".+" : /^\[.*\]$/.test(s) || s.startsWith(":") ? "[^/]+" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  return new RegExp(`^/${parts.join("/")}/?$`);
}

const pathOf = (p: string | null): string | null => {
  if (!p) return null;
  try {
    return new URL(p, "http://x").pathname;
  } catch {
    return null;
  }
};

/** PLA-I114-7: a sign-in screen; landing there is a session problem, not a screen that leads elsewhere. */
const SIGN_IN = /^(login|log-in|signin|sign-in|signup|sign-up|entrar|ingresar|acceder|registro|registrarse|register|oauth|auth|callback)$/i;
export const isSignIn = (path: string) => path.split("/").filter(Boolean).some((x) => SIGN_IN.test(x));

/** What the map knows of each screen's photos: the photo, where a screen only leads (a redirect), or why its last try
 *  failed. */
export type MapShots = { photos: Record<string, MapaPhoto>; redirects: Record<string, string>; fallos: Record<string, string> };

/**
 * By route, the newest outcome among the good desktop stills whose path (or landing URL) matches it and the failed
 * stills of the Mapa's own passes (page key mapa-…). A good one is the photo. PLA-I114-7: a failed one that landed on
 * another page (not a sign-in screen) is a screen that only leads there; any other failure keeps its reason, and an
 * older photo is no longer shown (an app's /admin kept its «no encontrada» photo).
 */
export async function mapShots(db: Db, projectId: string, slug: string, routes: string[]): Promise<MapShots> {
  const out: MapShots = { photos: {}, redirects: {}, fallos: {} };
  if (!routes.length) return out;
  const stills = await readerOf(db).find("captureStills", { projectId, viewport: "desktop", side: null, dirty: false }, { orderBy: [{ column: "path" }, { column: "takenAt", desc: true }] });
  // The newest of each path.
  const rows = stills.filter((s) => s.status === "ok" || s.pageKey.startsWith("mapa-")).filter((s, i, all) => i === 0 || all[i - 1]!.path !== s.path);
  // Fixed routes first, so «/producto/nuevo» takes its own still before «/producto/[id]» does.
  const pats = routes.map((r) => ({ r, re: routePattern(r), fixed: !/[[:*]/.test(r) }));
  const match = (p: string) => pats.find((x) => x.fixed && x.re.test(p)) ?? pats.find((x) => x.re.test(p));
  const newest = new Map<string, { row: (typeof rows)[number]; at: string }>();
  for (const row of rows) {
    const at = row.takenAt.toISOString();
    // A good still also counts for the page it landed on; a failed one only for the page it was asked for.
    for (const p of row.status === "ok" ? [pathOf(row.path), pathOf(row.url)] : [pathOf(row.path)]) {
      if (!p) continue;
      const m = match(p);
      if (!m) continue;
      const had = newest.get(m.r);
      if (!had || had.at < at) newest.set(m.r, { row, at });
      break;
    }
  }
  for (const [route, { row, at }] of newest) {
    if (row.status === "ok") {
      out.photos[route] = { url: imageUrl(slug, row.id), takenAt: at };
      continue;
    }
    const asked = pathOf(row.path);
    const landed = pathOf(row.url);
    if (landed && landed !== asked && !isSignIn(landed)) out.redirects[route] = landed;
    else out.fallos[route] = (row.error ?? "").slice(0, 300);
  }
  return out;
}
