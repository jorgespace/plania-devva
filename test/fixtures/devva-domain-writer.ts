// PLA-I3-3: a second process writing a domain event with the rows it explains, for
// test/store-devva-domain-events.test.ts.
//   devva-domain-writer.ts <prefix> <n> [die-in-write]
// Writes one commit: an agent run row moved to running (which derives run.started), a machine_state row and a
// change.approved event naming it. With die-in-write it exits after staging all of that, before the commit. Prints
// "ACK <n>" once the write returns. PLANIA_DEVVA_CRASH=after-commit makes it die right after the commit.
import { DevvaStore } from "../../src/store/devva.js";
import { emitDomainEvent } from "../../src/store/domain-events.js";

const [prefix, n, mode] = process.argv.slice(2);
const P = "00000000-0000-4000-8000-0000000000d1";
const store = await DevvaStore.open({ prefix: prefix!, snapshotEvery: 0 });
await store.write(P, {}, async (uow) => {
  await uow.update("agentRuns", { id: "00000000-0000-4000-8000-0000000000a1" }, { status: "running", startedAt: uow.now });
  await uow.insert("machineState", { key: `domain.${n}`, value: { n: Number(n) } });
  await emitDomainEvent(uow, { type: "change.approved", projectId: P, payload: { row: `domain.${n}` } });
  if (mode === "die-in-write") process.exit(137);
});
console.log(`ACK ${n}`);
store.close();
