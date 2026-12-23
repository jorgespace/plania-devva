// Plania Light: pnpm light:preview prints exactly what light-sync would send now, from this install's own store
// (read only: nothing is sent and nothing is written), then whether it passes the contract and the secret check.
// --summary prints only the counts and the checks. Exit 1 when the snapshot would not be sent.
import { parseArgs } from "node:util";
import { makeDb, useDb } from "../src/db/client.js";
import { DevvaStore } from "../src/store/devva.js";
import { lightSnapshotSchema } from "../src/lib/light-contract.js";
import { finalCheck, plainKnownSecrets } from "../src/light/clean.js";
import { ideaUpdatesOf } from "../src/light/ideas.js";
import { lightConfig } from "../src/light/sign.js";
import { loadInstallState } from "../src/install-state.js";
import { buildLightSnapshot } from "../src/light/snapshot.js";
import { lightKeys, readIdeas } from "../src/light/state.js";

const { values } = parseArgs({ options: { summary: { type: "boolean", default: false } }, strict: true });
// Read-only: boot folds the log into memory and writes nothing to the engine, not even the projection.
const store = await DevvaStore.open({ prefix: process.env.PLANIA_DEVVA_PREFIX?.trim() || "plania", timeoutMs: 60_000, readOnly: true });
useDb(store.handle);
const { db } = makeDb();
// The settings saved on the Plania Light page (install_state) count too, when .env has none.
await loadInstallState(db);
const known = plainKnownSecrets();
const ideas = await readIdeas(db);
const snapshot = await buildLightSnapshot(db, { known, fromLight: lightKeys(ideas), ideaUpdates: ideaUpdatesOf(ideas) });
const cards = snapshot.projects.flatMap((p) => p.data.te_toca.items).map((i) => i.card);
const body = JSON.stringify(snapshot, null, 2);
if (!values.summary) console.log(body);

const parsed = lightSnapshotSchema.safeParse(snapshot);
const found = finalCheck(snapshot, known);
const config = lightConfig();
const out = (s: string) => console.error(s);
out("");
out(`projects ${snapshot.projects.length} · activity ${snapshot.activity.length} · cards ${cards.filter(Boolean).length} of ${cards.length} (${cards.reduce((n, c) => n + (c?.photos.length ?? 0), 0)} photos) · idea updates ${snapshot.idea_updates.length} · ${Buffer.byteLength(JSON.stringify(snapshot))} bytes`);
out(parsed.success ? "✓ contract (schema_version " + snapshot.schema_version + ")" : `✗ contract: ${parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".")} ${i.code}`).join("; ")}`);
out(found.length ? `✗ secret check, nothing would be sent: ${found.map((f) => `${f.field} (${f.rule})`).join(", ")}` : "✓ secret check");
out(config === null ? "· light-sync is off (no PLANIA_LIGHT_URL and PLANIA_LIGHT_SECRET, nothing saved on the Plania Light page)" : "error" in config ? `· light-sync is off: ${config.error}` : `· light-sync is on: ${config.url}/api/sync`);
store.close();
process.exit(parsed.success && !found.length ? 0 : 1);
