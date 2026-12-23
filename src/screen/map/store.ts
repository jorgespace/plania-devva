// PLA-I110-1: a project's app map in the store (tables app_map*). One current map per project:
// saveMap replaces the old one whole in one write, mapRead gives the Mapa door and the agents what was read.
// The reader that fills it from the code is PLA-I110-2; the door that draws it is PLA-I110-3.
import type { Db } from "../../db/client.js";
import type { MapaRead } from "../../../ui/src/lib/mapa.js";
import { mapShots } from "./photos.js";
import type { AppMapPlace, AppMapStatus } from "../../db/schema.js";
import { readerOf, storeOf } from "../../store/port.js";

export type MapPart = { key: string; name: string; place: AppMapPlace; menuOrder: number | null };
export type MapScreen = { route: string; file: string; part: string; files: string[] };
export type MapLink = { from: string; to: string };
export type MapPiece = { file: string; name: string; routes: string[] };

/** What a read of the code found, as saveMap takes it. */
export type MapInput = {
  status: AppMapStatus;
  framework?: string | null;
  commit?: string | null;
  home?: string | null;
  error?: string | null;
  parts?: MapPart[];
  screens?: MapScreen[];
  links?: MapLink[];
  pieces?: MapPiece[];
};

/** The map as the screen and the agents read it (read null until the code was read once); its shape is the screen's. */
export type MapView = MapaRead;

export class MapInvalid extends Error {}

/** Every screen sits in a part the map has, every link and piece names a screen it has, one home at most. */
function validate(m: MapInput): void {
  const parts = new Set((m.parts ?? []).map((p) => p.key));
  const routes = new Set((m.screens ?? []).map((s) => s.route));
  for (const s of m.screens ?? []) if (!parts.has(s.part)) throw new MapInvalid(`screen ${s.route} is in part ${s.part}, which the map does not have`);
  for (const l of m.links ?? []) if (!routes.has(l.from) || !routes.has(l.to)) throw new MapInvalid(`link ${l.from} -> ${l.to} names a screen the map does not have`);
  for (const p of m.pieces ?? []) for (const r of p.routes) if (!routes.has(r)) throw new MapInvalid(`piece ${p.file} names screen ${r}, which the map does not have`);
  if (m.home && !routes.has(m.home)) throw new MapInvalid(`home ${m.home} is not a screen of the map`);
  if ((m.parts ?? []).filter((p) => p.place === "inicio").length > 1) throw new MapInvalid("more than one part is the home page's");
  if (m.status !== "ok" && (m.screens ?? []).length) throw new MapInvalid(`a map with status ${m.status} has no screens`);
}

/** Replaces the project's map with this read, whole. Throws MapInvalid when the read contradicts itself. */
export async function saveMap(db: Db, projectId: string, m: MapInput, at = new Date()): Promise<void> {
  validate(m);
  await storeOf(db).write(projectId, {}, async (uow) => {
    const old = (await uow.delete("appMaps", { projectId })).map((x) => x.id);
    // The store has no foreign keys: the old map's own rows go with it here.
    if (old.length) for (const table of ["appMapParts", "appMapScreens", "appMapLinks", "appMapPieces"] as const) await uow.delete(table, { mapId: old });
    const { id: mapId } = await uow.insert("appMaps", { projectId, status: m.status, framework: m.framework ?? null, commit: m.commit ?? null, homeRoute: m.home ?? null, error: m.error ?? null, readAt: at });
    for (const p of m.parts ?? []) await uow.insert("appMapParts", { mapId, key: p.key, name: p.name, place: p.place, menuOrder: p.menuOrder });
    for (const s of m.screens ?? []) await uow.insert("appMapScreens", { mapId, route: s.route, file: s.file, partKey: s.part, files: s.files });
    // A link named twice is kept once.
    const links = new Map((m.links ?? []).map((l) => [JSON.stringify([l.from, l.to]), l]));
    for (const l of links.values()) await uow.insert("appMapLinks", { mapId, fromRoute: l.from, toRoute: l.to });
    for (const p of m.pieces ?? []) await uow.insert("appMapPieces", { mapId, file: p.file, name: p.name, routes: p.routes });
  });
}

/** The project's current map; null when the project does not exist. */
export async function mapRead(db: Db, slug: string): Promise<MapView | null> {
  const r = readerOf(db);
  const p = await r.get("projects", { slug });
  if (!p) return null;
  const m = await r.get("appMaps", { projectId: p.id });
  if (!m) return { slug, read: null };
  const [parts, screens, links, pieces, names] = await Promise.all([
    r.find("appMapParts", { mapId: m.id }, { orderBy: [{ column: "menuOrder" }, { column: "key" }] }),
    r.find("appMapScreens", { mapId: m.id }, { orderBy: [{ column: "route" }] }),
    r.find("appMapLinks", { mapId: m.id }, { orderBy: [{ column: "fromRoute" }, { column: "toRoute" }] }),
    r.find("appMapPieces", { mapId: m.id }, { orderBy: [{ column: "file" }] }),
    // PLA-I110-5: the names the PO proposed and the owner chose outlive the read; the reader's name is the fallback.
    r.find("appMapPartNames", { projectId: p.id }),
  ]);
  const named = new Map(names.map((n) => [n.partKey, n]));
  const count = new Map<string, number>();
  for (const s of screens) count.set(s.partKey, (count.get(s.partKey) ?? 0) + 1);
  return {
    slug,
    read: {
      status: m.status,
      framework: m.framework,
      commit: m.commit,
      home: m.homeRoute,
      error: m.error,
      readAt: m.readAt.toISOString(),
      parts: parts.map((x) => ({ key: x.key, name: named.get(x.key)?.name ?? x.name, nameBy: named.get(x.key)?.nameBy ?? "reader", place: x.place, menuOrder: x.menuOrder, screens: count.get(x.key) ?? 0 })),
      screens: screens.map((s) => ({ route: s.route, file: s.file, part: s.partKey, files: s.files })),
      links: links.map((l) => ({ from: l.fromRoute, to: l.toRoute })),
      pieces: pieces.map((x) => ({ file: x.file, name: x.name, routes: x.routes })),
      // PLA-I110-3: each screen's latest photo, when Plania has one. PLA-I114-7: and where a screen only leads, or why
      // its last photo failed.
      ...(await mapShots(db, p.id, slug, screens.map((s) => s.route))),
    },
  };
}
