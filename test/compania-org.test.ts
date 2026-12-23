// PLA-I33: Compañía como organización, the rules in lib/org.ts and lib/compania.ts with fake data (no browser, no
// database): the plumbing line, the redirects that replaced the preview sheet, and the result that replaces a
// message's buttons. Fake names and numbers only.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Loaded by URL so the root typecheck (NodeNext, no JSX) does not follow them; `pnpm build` checks them.
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const lib = await load("lib/org.ts");
const compLib = await load("lib/compania.ts");

test("ADR 0008: components/pedir.tsx is gone (Inicio's field became the palette); PedirBox must not come back", () => {
  for (const f of ["../ui/src/components/pedir.tsx", "../ui/src/components/paleta/paleta.tsx"]) {
    const url = new URL(f, import.meta.url);
    if (existsSync(url)) assert.equal(readFileSync(url, "utf8").includes("export function PedirBox"), false, f);
  }
});

test("I33-2 → I35: the preview sheet is gone; /ceo?p=x and ?vista=x redirect to /p/x", () => {
  assert.equal(compLib.ceoRedirect("?p=x"), "/p/x");
  assert.equal(compLib.ceoRedirect("?equipo"), "/machine");
  assert.equal(compLib.ceoRedirect("?vista=x"), "/p/x");
  assert.equal(compLib.ceoRedirect(""), null);
});

// ---- PLA-I33-4: one test per state in the Design doc's Scope

test("I33-4 state compañía detenida: the plumbing line reads detenida", () => {
  assert.deepEqual(lib.plumbingLine({ spend: 912_000, running: 0, paused: true }), { text: "912k · detenida", tone: "idle" });
});

test("PLA-21: no budget state: however many tokens, the plumbing line never turns red or says sin presupuesto", () => {
  assert.equal(lib.plumbingLine({ spend: 900_000_000, running: 1, paused: false }).tone, "ok");
  assert.equal("no_budget" in lib.MEMBER_STATE, false);
});
