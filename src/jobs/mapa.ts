// PLA-I110-2: each project's app map is read again when its start branch moved (src/screen/map/project.ts). The merge
// the GitHub poller sees reads it at once; this sweep catches the rest. A project whose branch did not move costs one
// rev-parse (the fetch is throttled to once a minute per repo).
import { refreshMaps } from "../screen/map/project.js";
import type { Job } from "./index.js";

export const mapaJob: Job = {
  name: "mapa",
  intervalMs: 10 * 60_000,
  runOnce: async (db) => refreshMaps(db),
};
