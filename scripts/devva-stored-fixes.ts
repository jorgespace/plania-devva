// The two upstream migrations that change stored rows, on the devva store: see src/store/stored-fixes.ts.
//   pnpm devva:stored-fixes
// Run it once, with the server stopped and a backup taken, on the store your .env names. Safe to run twice.
import { closeStore, withDb } from "../src/db/client.js";
import { storeOf } from "../src/store/port.js";
import { oldStills, sameCommitMark } from "../src/store/stored-fixes.js";

try {
  const { stills, steps } = await withDb((db) => storeOf(db).write("", {}, async (uow) => ({ stills: await oldStills(uow), steps: await sameCommitMark(uow) })));
  console.log(`captureStills: ${stills} old before-and-after still(s) deleted`);
  console.log(`tasks: ${steps.length} step(s) given back their «se ve» mark${steps.length ? `: ${steps.join(", ")}` : ""}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  await closeStore();
}
