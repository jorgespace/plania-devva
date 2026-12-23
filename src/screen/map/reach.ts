// PLA-I110-5: the screens a set of files reaches, from the project's current app map: every screen whose files (its
// page, layouts and everything they import, PLA-I110-2) hold one of them. The agents' app_map tool and a step's finish read it; the Mapa door never paints it.
import type { Db } from "../../db/client.js";
import { readerOf } from "../../store/port.js";

export type ReachedScreen = {
  /** The screen's address, as the app declares it (/listas/[id]). */
  route: string;
  /** The key of the part it is in. */
  part: string;
  /** The file that declares it. */
  file: string;
  /** Which of the given files this screen carries. */
  files: string[];
};

/** Repo-relative, as the map stores them: no leading "./" or "/". */
const norm = (f: string): string => f.trim().replace(/^\.?\/+/, "");

/**
 * The screens of the project's current map that carry any of these repo-relative files, by route. Empty when no file
 * reaches a screen, and when the map was never read (or the app has no screens).
 */
export async function screensReached(db: Db, projectId: string, files: string[]): Promise<ReachedScreen[]> {
  const want = [...new Set(files.map(norm).filter(Boolean))];
  if (!want.length) return [];
  const r = readerOf(db);
  const map = await r.get("appMaps", { projectId });
  if (!map) return [];
  const wanted = new Set(want);
  return (await r.find("appMapScreens", { mapId: map.id }, { orderBy: [{ column: "route" }] }))
    .map((s) => ({ route: s.route, part: s.partKey, file: s.file, files: s.files.filter((f) => wanted.has(f)) }))
    .filter((s) => s.files.length);
}
