// PLA-329, PLA-330, PLA-331: three things the Publicar sheet said wrong on a project with two migrations and a Vercel
// production. PLA-331: «Lleva 4 cambios a la base de datos (0049, 0050, 0049_x.sql y 1 más)» for two migrations.
// PLA-330: release_on «branch» made the sheet say «Este proyecto no se despliega» and «las migraciones corren en la
// base de esta computadora» while Despliegue showed Vercel deploying main, and the sheet did not watch the deploy.
// PLA-329: after Despliegue saved who migrates production, the sheet kept «Falta un dato» until a reload.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { migrationEntries } from "../src/mcp/release-ship.js";

const lib = (await import(new URL("../ui/src/lib/publicar.ts", import.meta.url).href)) as typeof import("../ui/src/lib/publicar.js");
const refresco = (await import(new URL("../ui/src/lib/refresco.ts", import.meta.url).href)) as typeof import("../ui/src/lib/refresco.js");
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("PLA-331: a migration named as a tag and as a file counts once", () => {
  const two = migrationEntries(["0049", "0050"], ["drizzle/0049_presupuesto.sql", "drizzle/0050_grupo_actores.sql"]);
  assert.deepEqual(two, ["0049_presupuesto.sql", "0050_grupo_actores.sql"]);
  const line = lib.migrationLine(two, "auto", "Tienda", "es", "deploy", false);
  assert.match(line, /^Lleva 2 cambios a la base de datos \(0049_presupuesto\.sql, 0050_grupo_actores\.sql\)\./);
  assert.doesNotMatch(line, /y 1 más|4 cambios/);
});

test("PLA-331: tags without files and files without tags still count once each", () => {
  assert.deepEqual(migrationEntries(["0007"], []), ["0007"]);
  assert.deepEqual(migrationEntries([], ["drizzle/0003_x.sql"]), ["0003_x.sql"]);
  assert.deepEqual(migrationEntries(["0003", "0004"], ["drizzle/0003_x.sql"]), ["0003_x.sql", "0004"], "0004 has no file");
  assert.deepEqual(migrationEntries(["3"], ["migrations/0003_x.sql"]), ["0003_x.sql"], "leading zeros do not matter");
  assert.deepEqual(migrationEntries(["0005", "0005"], []), ["0005"], "a repeated tag is one");
  assert.deepEqual(migrationEntries([], []), []);
});

test("PLA-331: the decision and the Deshacer card count with migrationEntries", () => {
  assert.match(read("src/api/company-decisions.ts"), /const migrations = migrationEntries\(tags, files\)/);
  assert.match(read("src/screen/read.ts"), /migrationEntries\(strs\(pl\.migrations\), strs\(pl\.migration_files\)\)\.length/);
});

test("PLA-330: a project released by branch with a host on Despliegue: the host deploys it", () => {
  const vercel = { provider: "vercel", project: "prj_1", url: "https://x.vercel.app" };
  const r = { into: "main", by_branch: true, deploy_host: vercel };
  const s = lib.deploySentence(r, "es");
  assert.equal(s?.kind, "host");
  assert.match(s!.text, /^Se despliega en Vercel/);
  assert.doesNotMatch(s!.text, /no se despliega/);
  assert.equal(lib.noDeploy(r), false);
  const line = lib.migrationLine(["0049_presupuesto.sql"], "auto", "Tienda", "es", "deploy", lib.noDeploy(r));
  assert.match(line, /En producción, el despliegue corre las migraciones/);
  assert.doesNotMatch(line, /base de esta computadora/);
});

test("PLA-330: by branch and no host at all is still «no se despliega»", () => {
  assert.equal(lib.noDeploy({ by_branch: true }), true);
  assert.equal(lib.noDeploy({ by_branch: true, deploy_host: null, deploy_host_unread: null }), true);
  assert.equal(lib.noDeploy({ by_branch: true, deploy_host_unread: { provider: "fly" } }), false, "a host deploys even unread");
  assert.equal(lib.noDeploy({ by_branch: false }), false);
  assert.equal(lib.noDeploy(null), false);
  assert.equal(lib.deploySentence({ into: "main", by_branch: true }, "es")?.kind, "branch");
});

test("PLA-330: the decision sends the host whatever counts as published, and the sheet watches it", () => {
  const dec = read("src/api/company-decisions.ts");
  assert.match(dec, /\.\.\.\(plan\.deploy_host \? \{ deploy_host: plan\.deploy_host \} : \{\}\)/);
  assert.doesNotMatch(dec, /!plan\.by_branch && plan\.deploy_host/);
  const sheet = read("ui/src/components/corriente/hojas.tsx");
  assert.match(sheet, /const host = r\?\.deploy_host \?\? null;/, "the after-publish watch follows the host, not by_branch");
  assert.match(sheet, /migrationLine\(r\.migrations, r\.migrate \?\? null, p\.title, undefined, r\.prod_migrations \?\? null, noDeploy\(r\)\)/);
});

test("PLA-329: a change applied in Despliegue reads again what Publicar and Te toca show", () => {
  const keys = refresco.afterAction("despliegue", "tienda").map((k) => JSON.stringify(k));
  for (const k of [["company"], ["inbox"], ["release"], ["company-project", "tienda"], ["project", "tienda"]]) assert.ok(keys.includes(JSON.stringify(k)), `${JSON.stringify(k)} in ${keys.join(", ")}`);
  assert.ok(!keys.includes(JSON.stringify(["camino", "tienda"])), "Camino's read comes with the apply's answer");
  const asked: unknown[] = [];
  void refresco.refreshAfter({ invalidateQueries: async (f) => void asked.push(f.queryKey) }, "despliegue", "tienda");
  assert.deepEqual(asked.map((k) => JSON.stringify(k)), keys, "each read right away, without the live stream");
  assert.match(read("ui/src/components/corriente/camino-cambios.tsx"), /if \(out\.applied > 0\) void refreshAfter\(client, "despliegue", r\.slug\)/);
});
