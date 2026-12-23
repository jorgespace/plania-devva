// PLA-I110-5: the names of a map's parts. The reader gives each part a first name from its route (place.ts partName);
// the product owner proposes one in the owner's words (name_by po, through name_map_parts); the owner confirms or
// renames it from «Renombrar partes» (name_by owner, POST /api/company/projects/:slug/mapa/partes). Names are kept per
// project and part key (app_map_part_names), apart from the map, so a new read keeps them. A proposal never replaces
// the owner's name. Every write goes through writeTx, as one project event.
import type { Db } from "../../db/client.js";
import type { AppMapNameBy } from "../../db/schema.js";
import { ToolError } from "../../mcp/errors.js";
import { findProject } from "../../mcp/queries.js";
import { writeTx, type Ctx } from "../../mcp/tx.js";
import { uowOf } from "../../store/port.js";

export const PART_NAME_MAX = 40;
export const PARTS_NAMED = "map.parts_named";

export type PartNameInput = { part: string; name: string | null };
export type NamePartsResult = { named: { part: string; name: string; name_by: AppMapNameBy }[]; cleared: string[]; kept: string[] };

const clean = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * Names parts of the project's current map. by po: proposals; a part the owner named is kept as it is. by owner: the
 * owner's names; a null name drops the part's stored name, so it shows the reader's name again. Refusals: MAP_NOT_READ (no map yet),
 * MAP_PART_UNKNOWN (a key the map does not have), MAP_PART_NAME (empty, too long, or null from an agent).
 */
export async function nameParts(db: Db, slug: string, names: PartNameInput[], by: AppMapNameBy, ctx: Ctx): Promise<NamePartsResult> {
  const p = await findProject(db, slug);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const m = await uow.get("appMaps", { projectId: p.id });
    if (!m) throw new ToolError("MAP_NOT_READ");
    const keys = new Set((await uow.find("appMapParts", { mapId: m.id })).map((r) => r.key));
    for (const n of names) {
      if (!keys.has(n.part)) throw new ToolError("MAP_PART_UNKNOWN", { part: n.part, parts: [...keys].sort() });
      if (n.name === null ? by !== "owner" : !clean(n.name) || clean(n.name).length > PART_NAME_MAX) throw new ToolError("MAP_PART_NAME", { part: n.part, max: PART_NAME_MAX });
    }
    const existing = await uow.find("appMapPartNames", { projectId: p.id, partKey: names.map((n) => n.part) });
    const ownerNamed = new Set(existing.filter((r) => r.nameBy === "owner").map((r) => r.partKey));
    const out: NamePartsResult = { named: [], cleared: [], kept: [] };
    for (const n of names) {
      if (by === "po" && ownerNamed.has(n.part)) {
        out.kept.push(n.part);
        continue;
      }
      const where = { projectId: p.id, partKey: n.part };
      if (n.name === null) {
        await uow.delete("appMapPartNames", where);
        out.cleared.push(n.part);
        continue;
      }
      const name = clean(n.name);
      if (await uow.get("appMapPartNames", where)) await uow.update("appMapPartNames", where, { name, nameBy: by, updatedAt: uow.now });
      else await uow.insert("appMapPartNames", { ...where, name, nameBy: by });
      out.named.push({ part: n.part, name, name_by: by });
    }
    if (out.named.length || out.cleared.length) await emit(PARTS_NAMED, null, { by, named: out.named, cleared: out.cleared });
    return out;
  });
}
