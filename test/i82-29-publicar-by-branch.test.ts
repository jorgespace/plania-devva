// PLA-I82-29 (guided test 4): Publicar on a project with no production deploy held on «no pude hacer la copia de
// producción» and said «En producción, el despliegue corre las migraciones»; after publishing by branch the Panel kept
// «Producción · Sin publicar todavía». A project that releases by branch now skips the assumed production copy, the
// sheet says main is updated and where the migrations run, and the Panel reads its last Publicar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dumpBeforeShip } from "../src/camino/backup.js";
import type { CaminoEnv } from "../src/camino/types.js";

const { migrationLine, PUBLICAR_WORDS } = (await import(new URL("../ui/src/lib/publicar.ts", import.meta.url).href)) as {
  migrationLine: (files: string[], how: "auto" | "manual" | null, title: string, language?: "es" | "en", prod?: "deploy" | "owner" | "none" | null, byBranch?: boolean) => string;
  PUBLICAR_WORDS: Record<"es" | "en", { branch: (into: string) => string }>;
};
const { publishedAt } = (await import(new URL("../ui/src/lib/circuito.ts", import.meta.url).href)) as {
  publishedAt: (cam: { plania: { by_branch?: boolean; released_at?: string | null } }, env: { deployed_at: string | null } | undefined) => string | null;
};

const env = (backup: "dump" | undefined, assumed: string[] = []) => ({ database: { provider: "neon", ...(backup ? { backup } : {}) }, assumed }) as unknown as CaminoEnv;

test("PLA-I82-29: a project that releases by branch skips the assumed production copy; one it asked for is kept", () => {
  assert.equal(dumpBeforeShip(env(undefined, ["backup"]), false), true, "a deployed project keeps the default copy");
  assert.equal(dumpBeforeShip(env(undefined, ["backup"]), true), false, "by branch: no assumed copy");
  assert.equal(dumpBeforeShip(env("dump"), true), true, "by branch, asked on purpose: copied");
  assert.equal(dumpBeforeShip(null, true), false);
});

test("PLA-I82-29: the sheet's database line for a project with no deploy names no production", () => {
  for (const how of ["auto", "manual", null] as const) {
    for (const prod of ["deploy", "owner", null] as const) {
      const es = migrationLine(["0012_abonos.sql"], how, "Tienda", "es", prod, true);
      assert.doesNotMatch(es, /producci[oó]n|despliegue/i, es);
      assert.match(es, /^Lleva un cambio a la base de datos \(0012_abonos\.sql\)\. Las migraciones corren /);
      assert.doesNotMatch(migrationLine(["0012_abonos.sql"], how, "Tienda", "en", prod, true), /production|deploy\b/i);
    }
  }
  assert.match(migrationLine(["a.sql"], "auto", "Tienda", "es", "deploy", true), /base de esta computadora/);
  assert.match(migrationLine(["a.sql"], "manual", "Tienda", "es", "deploy", true), /donde corras la app/);
  // A deployed project still says who migrates production.
  assert.match(migrationLine(["a.sql"], null, "Tienda", "es", "deploy", false), /En producción, el despliegue corre las migraciones/);
  assert.equal(PUBLICAR_WORDS.es.branch("main"), "Este proyecto no se despliega: publicar pone los cambios en main y ahí queda publicado.");
});

test("PLA-I82-29: after publishing by branch the Panel shows it published", () => {
  assert.equal(publishedAt({ plania: { by_branch: true, released_at: "2026-12-01T10:00:00Z" } }, { deployed_at: null }), "2026-12-01T10:00:00Z");
  assert.equal(publishedAt({ plania: { by_branch: true, released_at: null } }, undefined), null);
  assert.equal(publishedAt({ plania: { by_branch: false, released_at: "2026-12-01T10:00:00Z" } }, { deployed_at: null }), null, "a deployed project waits for its deploy");
  assert.equal(publishedAt({ plania: {} }, { deployed_at: "2026-11-30T09:00:00Z" }), "2026-11-30T09:00:00Z");
});

test("PLA-I82-29: the plan, the decision, the ship result and Camino's read carry by_branch; the sheet uses it", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.match(read("src/mcp/release-plan.ts"), /by_branch: await releasesByBranch\(db as Db, p\)/);
  assert.match(read("src/mcp/release-ship.ts"), /dumpBeforeShip\(env, plan\.by_branch\)/);
  assert.match(read("src/api/company-decisions.ts"), /plan\.by_branch \? \{ by_branch: true \}/);
  assert.match(read("src/camino/store.ts"), /released_at: released\?\.(?:at|createdAt)\.toISOString\(\) \?\? null/);
  const sheet = read("ui/src/components/corriente/hojas.tsx");
  assert.match(sheet, /\{pw\.branch\(r\.into\)\}/);
  assert.match(sheet, /done\.prod_migrations && !done\.by_branch/);
});
