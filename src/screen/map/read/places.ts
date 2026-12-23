// PLA-I110-2: every guess the map reader makes about an app's shape, in one place and tested (test/i110-2-leer.test.ts):
// which file is the menu bar, which part a screen is in, a part's first name, and where each part sits on the door.
//
// Where a part sits (the owner's layout rule, PLA-I110):
// - inicio: the part of the home page;
// - barra:  a tab of the app's menu bar, in the bar's order (menuOrder 1, 2…);
// - pocos:  admin-like parts, used by few;
// - fuera:  sign-in, sign-up, share and invite parts, and parts no other part and no tab links to;
// - abre:   the rest, opened from somewhere in the app.
// With no menu bar found, nothing is barra and no part is fuera just for having no link in: without the bar, what
// the tabs open would look unreached. The home stays inicio.
import type { AppMapPlace } from "../../../db/schema.js";
import type { MapLink, MapPart } from "../store.js";

/** A file that may hold the app's menu bar: a nav component, or the list of tabs it draws. */
export const NAV_FILE = /(^|[^a-z])(nav|navbar|navigation|navegacion|menu|tab-?bar|tabs|bottom-?bar|sidebar|side-?bar|barra|dock|header|cabecera)([^a-z]|$)/i;
/** Parts people arrive at from outside the app: signing in or up, a shared link, an invitation. */
export const OUTSIDE = /^(login|log-in|signin|sign-in|signup|sign-up|register|registro|registrarse|entrar|acceder|ingresar|auth|logout|salir|invite|invites|invitacion|invitaciones|invitar|share|shared|compartir|compartido|join|unirse|s|i|onboarding|bienvenida|welcome|reset|reset-password|forgot|forgot-password|recuperar|verify|verificar|callback|oauth)$/i;
/** Parts only a few people use: the people who run the app. */
export const FEW = /^(admin|administracion|administrador|backoffice|back-office|staff|internal|interno|superadmin|moderacion|moderation|ops)$/i;

/** A first segment that only says "inside the app": its screens are grouped by the segment after it. */
export const SHELL_PREFIX = /^(app|apps|panel|portal|dashboard|dash|console|consola|home|main|my|mi|me|u|user|workspace|w)$/i;

const PART_HOME = "inicio";

/** Whether a file's name says it may hold the menu bar (its folder names do not count). */
export const isNavFile = (file: string): boolean => NAV_FILE.test((file.split("/").pop() ?? "").replace(/\.[a-z]+$/i, ""));

/** The part a route belongs to: its first fixed segment ("/listas/[id]" → listas); the home page's part is inicio. */
export function partKeyOf(route: string, skip = 0): string {
  const fixed = route.split("/").filter((x) => x && !isDynamic(x));
  const seg = fixed[skip] ?? fixed[0] ?? route.split("/").filter(Boolean)[0];
  if (!seg) return PART_HOME;
  return seg.replace(/^:|[[\].]/g, "").toLowerCase() || PART_HOME;
}

/**
 * Every route's part. An app that keeps its screens under a prefix that names no part (/app/…, /panel/…, /dashboard/…)
 * is grouped by the segment after it, when four or more screens sit there, spread over three or more second segments.
 * The home page's part is inicio; when the home is not "/" (a landing page that sends signed-in people elsewhere), "/" is the
 * portada and the home's own part is the centre.
 */
export function partKeys(routes: string[], home: string | null): Map<string, string> {
  const firsts = new Map<string, string[]>();
  for (const r of routes) {
    const k = partKeyOf(r);
    firsts.set(k, [...(firsts.get(k) ?? []), r]);
  }
  const prefixes = new Set(
    [...firsts]
      .filter(([k, rs]) => SHELL_PREFIX.test(k) && rs.length >= 4 && new Set(rs.map((r) => partKeyOf(r, 1))).size >= 3)
      .map(([k]) => k),
  );
  const out = new Map<string, string>();
  for (const r of routes) {
    const first = partKeyOf(r);
    let key = prefixes.has(first) ? partKeyOf(r, 1) : first;
    if (r === "/" && home && home !== "/") key = "portada";
    out.set(r, key);
  }
  return out;
}

/**
 * The home page, at the centre of the door: "/" when it is a screen. A "/" that is not a tab of the menu bar and
 * redirects to one (a landing page that sends signed-in people to the app) gives way to that tab (the bar's first,
 * when it sends to several). With no "/", the menu's first tab.
 */
export function chooseHome(routes: string[], menu: string[] | null, rootRedirects: string[]): string | null {
  if (!routes.includes("/")) return menu?.[0] ?? null;
  if (!menu || menu.includes("/")) return "/";
  const tabs = rootRedirects.filter((r) => r !== "/" && menu.includes(r)).sort((a, b) => menu.indexOf(a) - menu.indexOf(b));
  return tabs[0] ?? "/";
}

export const isDynamic = (seg: string): boolean => seg.startsWith(":") || seg.startsWith("[") || seg === "*";

/** A first name for a part, from its key, until the PO proposes one and the owner confirms it (PLA-I110-5). */
export function partName(key: string): string {
  if (key === PART_HOME) return "Inicio";
  const words = key.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A shared piece's name, from its file: "product-card.tsx" and "ProductCard.tsx" are both «Product card». */
export function pieceName(file: string): string {
  let base = (file.split("/").pop() ?? file).replace(/\.[a-z]+$/i, "");
  if (base === "index") base = file.split("/").slice(-2, -1)[0] ?? base;
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_.]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The parts of a map and where each sits. screens: route → part key; home: the home page's route (or null); menu: the
 * menu bar's routes in order (null when none was found); links: between screens.
 */
export function placeParts(screens: Map<string, string>, home: string | null, menu: string[] | null, links: MapLink[]): MapPart[] {
  const keys = [...new Set(screens.values())];
  const homePart = home ? screens.get(home) ?? null : null;
  const order = new Map<string, number>();
  for (const r of menu ?? []) {
    const k = screens.get(r);
    if (k && k !== homePart && !order.has(k)) order.set(k, order.size + 1);
  }
  // A part is reached when a tab opens it or a screen of another part links into it.
  const reached = new Set<string>(order.keys());
  for (const l of links) {
    const a = screens.get(l.from);
    const b = screens.get(l.to);
    if (a && b && a !== b) reached.add(b);
  }
  const place = (k: string): AppMapPlace => {
    if (k === homePart) return "inicio";
    if (order.has(k)) return "barra";
    if (FEW.test(k)) return "pocos";
    if (OUTSIDE.test(k)) return "fuera";
    if (menu && !reached.has(k)) return "fuera";
    return "abre";
  };
  return keys
    .map((k) => {
      const p = place(k);
      return { key: k, name: partName(k), place: p, menuOrder: p === "inicio" ? 0 : (order.get(k) ?? null) };
    })
    .sort((a, b) => (a.menuOrder ?? 99) - (b.menuOrder ?? 99) || a.key.localeCompare(b.key));
}
