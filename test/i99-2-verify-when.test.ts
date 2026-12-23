// PLA-I99-2: each verify entry says when it runs: on every step (the default, also with no field) or once at the
// initiative's close. finish and the per-step lane run a step's entries; a standalone ticket runs them all; the close
// runs the ones marked close. Ajustes offers the two choices per command. Files through a fake reader or a scratch
// folder; the database is the test one.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { verifyListOf, verifyScopeOf } = await import("../src/runner/build-step.js");
const { parseQaSettings } = await import("../src/runner/qa-settings.js");
const { verifyPlan } = await import("../src/runner/verify.js");
const { verifyItems } = await import("../src/api/project-settings.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const aj = await import("../ui/src/lib/ajustes.js");
const { AJUSTES_VIEW_WORDS } = await import("../ui/src/lib/ajustes-words.js");

(globalThis as { React?: unknown }).React = React;
const ajustes = (await import(new URL("../ui/src/components/corriente/ajustes.tsx", import.meta.url).href)) as Record<string, any>;
const h = React.createElement;
const html = (el: React.ReactElement) => renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, null, el)));
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const read = (map: Record<string, string>) => (f: string) => {
  const hit = Object.entries(map).find(([name]) => f.endsWith(`/${name}`));
  return hit ? hit[1] : null;
};

let raw: TestDb;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i99-2-"));
before(async () => {
  raw = await resetTestDb();
});
after(async () => {
  await raw.end();
  rmSync(scratch, { recursive: true, force: true });
});

const LIST = [
  { name: "test", command: "pnpm test" },
  { name: "e2e", command: "pnpm e2e", when: "close" as const },
  { name: "lint", command: "pnpm lint", when: "step" as const },
];

test("check 1: the schema accepts when (step or close); an entry without it runs on every step", () => {
  const ok = parseQaSettings({ verify: LIST });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok && ok.settings.verify.map((v) => v.when ?? null), [null, "close", "step"]);
  const bad = parseQaSettings({ verify: [{ name: "x", command: "x", when: "nightly" }] });
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.field, "settings.qa.verify.0.when");
  const none = read({});
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: [{ name: "test", command: "pnpm test" }] } } }, "/r", none, "step").map((v) => v.command), ["pnpm test"]);
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: LIST } } }, "/r", none, "step").map((v) => v.command), ["pnpm test", "pnpm lint"]);
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: LIST } } }, "/r", none, "close").map((v) => v.command), ["pnpm e2e"]);
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: LIST } } }, "/r", none).map((v) => v.command), ["pnpm test", "pnpm e2e", "pnpm lint"], "all is the default");
});

test("the host's build runs with the step entries, never only at the close; a build moved to the close keeps the step's build", () => {
  const r = read({ "package.json": JSON.stringify({ scripts: { build: "next build" } }), "pnpm-lock.yaml": "x" });
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: LIST } } }, "/r", r, "step").map((v) => v.name), ["test", "lint", "build"]);
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: LIST } } }, "/r", r, "close").map((v) => v.name), ["e2e"]);
  const moved = [{ name: "test", command: "pnpm test" }, { name: "compila", command: "pnpm build", when: "close" as const }];
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: moved } } }, "/r", r, "step").map((v) => v.command), ["pnpm test", "pnpm run build"]);
  assert.deepEqual(verifyListOf({ settings: { qa: { verify: moved } } }, "/r", r, "close").map((v) => v.command), ["pnpm build"]);
});

test("check 2: finish runs only the step entries for a step of an initiative, and every entry for a standalone ticket", () => {
  const ws = path.join(scratch, "ws");
  mkdirSync(ws, { recursive: true });
  writeFileSync(path.join(ws, "package.json"), JSON.stringify({ scripts: { test: "x" } }));
  const owner = { agent: "a", session_id: "s1" };
  const step = { kind: "ticket", workType: "code", workspace: { worktree_path: ws }, owner, parentId: "11111111-1111-4111-8111-111111111111" } as never;
  const alone = { kind: "ticket", workType: "code", workspace: { worktree_path: ws }, owner, parentId: null } as never;
  const p = { settings: { qa: { verify: LIST } } };
  const a = verifyPlan(p, step, "s1");
  assert.deepEqual(a.run && a.items.map((i) => i.command), ["pnpm test", "pnpm lint"]);
  const b = verifyPlan(p, alone, "s1");
  assert.deepEqual(b.run && b.items.map((i) => i.command), ["pnpm test", "pnpm e2e", "pnpm lint"]);
  assert.equal(verifyScopeOf({ parentId: "x" }), "step");
  assert.equal(verifyScopeOf({}), "all");
  // A step whose whole list is at the close has nothing to run at finish.
  assert.equal(verifyPlan({ settings: { qa: { verify: [LIST[1]!] } } }, step, "s1").run, false);
});

test("Ajustes saves when per command: close names the ones at the close; a save without it keeps what each had", async () => {
  assert.deepEqual(verifyItems(["pnpm test", "pnpm e2e"], [], ["pnpm e2e"]), [{ name: "test", command: "pnpm test" }, { name: "e2e", command: "pnpm e2e", when: "close" }]);
  assert.deepEqual(verifyItems(["pnpm test", "pnpm e2e"], [{ name: "e2e", command: "pnpm e2e", when: "close" }]).map((v) => v.when ?? "step"), ["step", "close"]);
  await raw.query(`update projects set settings = settings || $2::jsonb where slug = $1`, ["filmia", JSON.stringify({ qa: { verify: [{ name: "test", command: "pnpm test" }], no_build: { reason: "sin servicio" }, verify_on_finish: true } })]);
  const base = "/api/company/projects/filmia/settings";
  let got = (await (await app.request(base, { headers: jorge() })).json()) as Record<string, any>;
  assert.deepEqual(got.verify, [{ name: "test", command: "pnpm test", when: "step" }]);
  const put = (b: unknown) => app.request(`${base}/verify`, { method: "PUT", headers: jorge(), body: JSON.stringify(b) });
  let res = await put({ version: got.version, commands: ["pnpm test", "pnpm e2e"], close: ["pnpm e2e"] });
  assert.equal(res.status, 200, await res.clone().text());
  got = (await res.json()) as Record<string, any>;
  assert.deepEqual(got.verify.map((v: { when: string }) => v.when), ["step", "close"]);
  const stored = (await raw.query(`select settings->'qa'->'verify' as v from projects where slug = 'filmia'`)).rows[0].v;
  assert.deepEqual(stored, [{ name: "test", command: "pnpm test" }, { name: "e2e", command: "pnpm e2e", when: "close" }], "every step is stored without the field");
  // Removing the build with a reason (Construccion's save, no close) keeps each command's when.
  res = await put({ version: got.version, commands: ["pnpm test", "pnpm e2e"], no_build: "otra razón" });
  got = (await res.json()) as Record<string, any>;
  assert.deepEqual(got.verify.map((v: { when: string }) => v.when), ["step", "close"]);
});

test("check 3: Ajustes shows the two choices in plain Spanish, one select per command", () => {
  const w = AJUSTES_VIEW_WORDS.es.cuando;
  assert.deepEqual([w.step, w.close], ["En cada paso", "Al cerrar la iniciativa"]);
  assert.deepEqual([AJUSTES_VIEW_WORDS.en.cuando.step, AJUSTES_VIEW_WORDS.en.cuando.close], ["On every step", "At the initiative's close"]);
  assert.deepEqual(aj.cuandoInicial([{ name: "test", command: "pnpm test" }, { name: "e2e", command: "pnpm e2e", when: "close" }]), { "pnpm e2e": "close" });
  assert.deepEqual(aj.alCerrar(["pnpm test", "pnpm e2e", "pnpm x"], { "pnpm e2e": "close", "pnpm test": "step" }), ["pnpm e2e"]);
  const a = { slug: "filmia", title: "Filmia", version: 1, verify: [{ name: "test", command: "pnpm test", when: "step" }, { name: "e2e", command: "pnpm e2e", when: "close" }], build: null, context: [], capture: null, avanzado: [] };
  const out = html(h(ajustes.Pruebas, { a }));
  assert.match(out, /Cuándo corre cada uno/);
  assert.equal((out.match(/<select/g) ?? []).length, 2);
  assert.match(out, /aria-label="Cuándo corre pnpm e2e"/);
  assert.match(out, /<option value="close" selected="">Al cerrar la iniciativa<\/option>/);
  assert.match(out, /<option value="step" selected="">En cada paso<\/option>/);
  for (const bad of [/PLA-/, /sandbox/i, /\bclose\b(?!")/]) assert.doesNotMatch(out.replace(/value="(step|close)"/g, ""), bad);
});
