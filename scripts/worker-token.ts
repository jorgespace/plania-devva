// PLA-I60-8 (T8): the owner's step for a runner worker on another machine.
//   pnpm worker:token <worker-id> --machine <host> --project <slug> [--project <slug>…] [--capacity N]
//       issues (or replaces) the worker's token and prints it once; the server keeps only its sha256.
//   pnpm worker:token <worker-id> --revoke
//       the token stops working and the worker hosts nothing; runs it still holds end as worker lost.
// Then, on the other machine: pnpm worker (see scripts/worker.ts).
import { parseArgs } from "node:util";
import { closeStore, withDb } from "../src/db/client.js";
import { issueWorkerToken, revokeWorkerToken } from "../src/runner/remote.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { machine: { type: "string" }, project: { type: "string", multiple: true }, capacity: { type: "string" }, revoke: { type: "boolean" } },
});
const id = positionals[0];
if (!id) {
  console.error("usage: pnpm worker:token <worker-id> --machine <host> --project <slug> [--project <slug>] [--capacity N] | --revoke");
  process.exit(2);
}
await withDb(async (db) => {
  if (values.revoke) {
    console.log((await revokeWorkerToken(db, id)) ? `Worker ${id}: token revoked.` : `No remote worker ${id}.`);
    return;
  }
  if (!values.machine || !values.project?.length) {
    console.error("--machine and at least one --project are needed");
    process.exit(2);
  }
  const out = await issueWorkerToken(db, { id, machine: values.machine, projects: values.project, capacity: values.capacity ? Number(values.capacity) : undefined });
  console.log(`Worker ${id} hosts: ${out.projects.join(", ")}`);
  console.log(`Token (shown once; put it in PLANIA_WORKER_TOKEN on that machine): ${out.token}`);
});
await closeStore();
