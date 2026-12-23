// PLA-328: pictures never hold the owner's Aceptar; the automatic accept still holds on them and waits for them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { autoVerdict } from "../src/api/auto-accept.js";
import type { Decision } from "../src/api/company-decisions.js";

const card = (extra: Partial<Decision>): Decision =>
  ({ id: "m-00000000-0000-4000-8000-000000000000", kind: "pr", asker: { agent: "taller-x", role: "taller" }, hold: null, verify: null, state: null, actions: ["fusionar"], ...extra }) as Decision;
const noDb = new Proxy({}, { get: () => { throw new Error("the photo rule answers before reading the database"); } }) as never;

test("a failed photo pass holds the automatic accept with its reason", async () => {
  assert.equal(await autoVerdict(noDb, {} as never, card({ photos_note: "Faltan fotos: no se abrió la página" })), "Faltan fotos: no se abrió la página");
});
