// PLA-I110-2: from the screens a framework reader found to the map saveMap stores: each screen's files through the
// import graph, the menu bar, the links between screens, the parts and where they sit, and the pieces screens share.
import type { MapInput, MapLink, MapPiece } from "../store.js";
import type { ImportGraph } from "./graph.js";
import { routeMatcher } from "./match.js";
import { chooseHome, isNavFile, partKeys, pieceName, placeParts } from "./places.js";

/** One screen as a framework reader found it: its address, the file that declares it, and where its imports start. */
export type RawScreen = { route: string; file: string; roots: string[]; layouts: string[] };

/** The most shared pieces kept per map: enough for the door's side card and a part's page. */
export const MAX_PIECES = 60;
const COMPONENT = /\.(tsx|jsx)$/;

export async function shapeMap(graph: ImportGraph, framework: string, raw: RawScreen[], shellFiles: string[]): Promise<MapInput> {
  if (!raw.length) return { status: "sin_pantallas", framework };
  const routes = raw.map((s) => s.route);
  const match = routeMatcher(routes);
  const screenFiles = new Set(raw.map((s) => s.file));
  const frameFiles = new Set(raw.flatMap((s) => s.layouts));

  const files = new Map<string, Set<string>>();
  for (const s of raw) {
    const reach = await graph.reach(s.roots);
    reach.add(s.file);
    files.set(s.route, reach);
  }
  const used = new Map<string, string[]>();
  for (const s of raw) for (const f of files.get(s.route)!) used.set(f, [...(used.get(f) ?? []), s.route]);
  // The app shell: what more than half of the screens carry (the root layout and its menu, the theme…).
  const shell = new Set(raw.length > 1 ? [...used].filter(([f, rs]) => rs.length > raw.length / 2 && !screenFiles.has(f)).map(([f]) => f) : []);

  // The menu bar: of the nav-named files the layouts or the router reach (never through a screen), the one with two or
  // more tabs that the most screens carry (a section's own sub-menu is carried by few), then the one with more tabs.
  const layoutReach = await graph.reach([...frameFiles, ...shellFiles], screenFiles);
  const candidates = [...new Set([...layoutReach, ...shell])].filter((f) => isNavFile(f) && !screenFiles.has(f)).sort();
  let menu: string[] | null = null;
  let menuFile: string | null = null;
  let best = -1;
  for (const f of candidates) {
    const tabs = [...new Set((await graph.targetsOf(f)).map(match).filter((r): r is string => !!r))];
    const score = (used.get(f)?.length ?? 0) * 1000 + tabs.length;
    if (tabs.length >= 2 && score > best) {
      menu = tabs;
      menuFile = f;
      best = score;
    }
  }

  // Links: where each screen's own files send people; the shell and the menu are the ring, not a link.
  const links: MapLink[] = [];
  const seen = new Set<string>();
  for (const s of raw) {
    for (const f of [...files.get(s.route)!].sort()) {
      if (shell.has(f) || f === menuFile) continue;
      for (const t of await graph.targetsOf(f)) {
        const to = match(t);
        const k = `${s.route}\n${to}`;
        if (to && to !== s.route && !seen.has(k)) {
          seen.add(k);
          links.push({ from: s.route, to });
        }
      }
    }
  }

  const root = raw.find((s) => s.route === "/");
  const home = chooseHome(routes, menu, root ? (await graph.targetsOf(root.file, "redirects")).map(match).filter((r): r is string => !!r) : []);
  const partOf = partKeys(routes, home);
  const parts = placeParts(partOf, home, menu, links);

  const pieces: MapPiece[] = [...used]
    .filter(([f, rs]) => rs.length >= 2 && COMPONENT.test(f) && !screenFiles.has(f) && !frameFiles.has(f))
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, MAX_PIECES)
    .map(([file, rs]) => ({ file, name: pieceName(file), routes: [...rs].sort() }));

  return {
    status: "ok",
    framework,
    home,
    parts,
    screens: raw.map((s) => ({ route: s.route, file: s.file, part: partOf.get(s.route)!, files: [...files.get(s.route)!].sort() })),
    links,
    pieces,
  };
}
