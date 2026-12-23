// PLA-326: a stacked step (its blocker delivered but not landed) showed a white «Aceptar» that the server refused with
// STACK_ORDER, and the screen read «No se pudo (STACK_ORDER)». The card now holds with the step to accept first, and a
// refusal that carries the server's plain sentence says it instead of the code.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { postMessage, resolveThread } = await import("../src/runner/threads.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const { decisionRefusalText, ACTS_WORDS } = await load("lib/acts-words.ts");
const { words } = await load("lib/i18n.ts");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const po = { actor: { agent: "po-tienda", session_id: "po-1" } };

before(async () => {
  raw = await resetTestDb();
  const projectId = (await raw.query("insert into projects (slug, title, key_prefix, runs_paused) values ('tienda','Tienda','TND', false) returning id")).rows[0].id;
  await raw.query("insert into agents (slug, name, role, kind, project_id) values ('taller-tienda','Taller','taller','bot',$1)", [projectId]);
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

const make = async (title: string, extra: Record<string, unknown> = {}) =>
  ((await writes.createTask(db, { project: "tienda", title, status: "Ready", scope: "s", checks: ["c"], ...extra } as never, po)) as { key: string }).key;

const deliver = async (key: string, title: string, n: number) => {
  const url = `https://github.com/acme/tienda/pull/${n}`;
  await raw.query("update tasks set status = 'In review', status_changed_at = now(), branch = $2, pr_url = $3 where key = $1", [key, `plania/${key.toLowerCase()}`, url]);
  await raw.query("update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)", [key]);
  await postMessage(db, await resolveThread(db, "tienda"), { author: { agent: "taller-tienda", role: "taller" }, body: `${key} listo`, links: [{ kind: "ticket", ref: key, title }, { kind: "pr", ref: url, title: "PR" }] }, po);
};

const card = async (key: string) => (await decisionsRead(db)).find((d) => d.ref === key && (d.kind === "pr" || d.kind === "deliverable") && !d.state) ?? null;

test("a stacked delivery holds with the step to accept first, and frees once that step lands", async () => {
  const a = await make("Anillo bajo el bote");
  const b = await make("Reloj en solitario", { blocked_by: [a] });
  await deliver(a, "Anillo bajo el bote", 11);
  await deliver(b, "Reloj en solitario", 12);

  const under = await card(a);
  assert.ok(under, "the step below has its card");
  assert.equal(under!.hold, null, "the step below is not stacked on anything");

  const top = await card(b);
  assert.ok(top, "the stacked step has its card");
  assert.equal(top!.hold, "Primero acepta «Anillo bajo el bote»: este paso está construido encima de él.");

  // The step below goes back to Taller: still stacked, but it is not the owner's to accept now.
  await raw.query("update tasks set status = 'In progress' where key = $1", [a]);
  assert.equal((await card(b))!.hold, "Espera a que «Anillo bajo el bote» esté lista: este paso está construido encima de él.");

  // It lands: the stacked step may be accepted.
  await raw.query("update tasks set status = 'Merged' where key = $1", [a]);
  assert.equal((await card(b))!.hold, null);
});

test("a refusal says the server's sentence, never the bare code; codes with their own words keep them", () => {
  const w = words(ACTS_WORDS, "es");
  const hint = "Primero acepta «Anillo bajo el bote»: este paso está construido encima de él.";
  assert.equal(decisionRefusalText("STACK_ORDER", { hint, under: "TND-1" }, w), hint);
  assert.equal(decisionRefusalText("MERGE_FAILED", { hint: "The PR could not be merged." }, w), "No se pudo fusionar: revisa el PR.");
  assert.equal(decisionRefusalText("SOMETHING_NEW", {}, w), "No se pudo (SOMETHING_NEW). Recarga la página: puede que ya haya cambiado.");
  assert.equal(decisionRefusalText("SOMETHING_NEW", { hint: "  " }, w), "No se pudo (SOMETHING_NEW). Recarga la página: puede que ya haya cambiado.");
});
