// Usage: PLANIA_DEVVA_PREFIX=demo_x node --import tsx scripts/map-sample.ts <slug> [--large]
// PLA-I110-3: --large puts the larger sample (11 parts, 65 screens) instead.
// PLA-I110-1: puts the sample shop's map (src/screen/map/sample.ts) on a project of a demo or test store, so the
// Mapa door has something to draw before the reader (PLA-I110-2) exists. Refuses any store whose lobe prefix
// (PLANIA_DEVVA_PREFIX) does not start with demo_ or t_: the map of a real project is only ever read from its code.
import { closeStore, withDb } from "../src/db/client.js";
import { SAMPLE_MAP, SAMPLE_MAP_LARGE } from "../src/screen/map/sample.js";
import { saveMap } from "../src/screen/map/store.js";
import { readerOf } from "../src/store/port.js";

const slug = process.argv[2];
if (!slug) throw new Error("usage: map-sample <slug>");
const prefix = process.env.PLANIA_DEVVA_PREFIX?.trim() || "plania";
if (!/^(demo|t)_/.test(prefix)) throw new Error(`refusing to write a sample map into the store on prefix ${prefix}`);
await withDb(async (db) => {
  const p = await readerOf(db).get("projects", { slug });
  if (!p) throw new Error(`no project ${slug}`);
  await saveMap(db, p.id, process.argv.includes("--large") ? SAMPLE_MAP_LARGE : SAMPLE_MAP);
});
console.log(`sample map saved on ${slug} (${prefix})`);
await closeStore();
process.exit(0);
