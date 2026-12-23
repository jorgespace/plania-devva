// PLA-113 (guided test PLA-86, F-2): every /p/<slug> link opens the project in La corriente, and ?task=KEY opens
// that step, idea or initiative there. The old project page it once kept behind ?pagina (reached from Ajustes) is
// gone, so ?pagina lands in La corriente like the rest.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const lib = (await import(new URL("../ui/src/lib/corriente.ts", import.meta.url).href)) as Record<string, any>;

test("PLA-113: /p/<slug> goes to La corriente; ?task opens the thing; ?pagina does too", () => {
  const go = (search: string) => lib.oldProjectHref("mianovia", search);
  assert.equal(go(""), lib.hrefOf({ slug: "mianovia" }));
  assert.equal(go("?task=MIA-38"), lib.hrefOf({ slug: "mianovia", ver: { kind: "paso", key: "MIA-38" } }));
  assert.equal(go("?task=MIA-I10-5"), lib.hrefOf({ slug: "mianovia", ver: { kind: "paso", key: "MIA-I10-5" } }), "a phase is a step");
  assert.equal(go("?task=MIA-I10"), lib.hrefOf({ slug: "mianovia", ver: { kind: "iniciativa", key: "MIA-I10" } }));
  assert.equal(go("?task=MIA-IDEA4"), lib.hrefOf({ slug: "mianovia", ver: { kind: "idea", key: "MIA-IDEA4" } }));
  assert.equal(go("?pagina"), lib.hrefOf({ slug: "mianovia" }));
  assert.equal(go("?pagina&task=MIA-38"), lib.hrefOf({ slug: "mianovia", ver: { kind: "paso", key: "MIA-38" } }));
  assert.match(go("?task=MIA-38"), /^\/ceo\?proyecto=mianovia/);
  assert.equal(lib.oldProjectHref("", ""), lib.HOME, "no slug: home");
});

test("PLA-113: the route always redirects; Ajustes holds no link to the old page, and the page is gone", async () => {
  const app = await readFile(new URL("../ui/src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /<Route path="\/p\/:slug" element=\{<ProjectRoute \/>\} \/>/);
  assert.match(app, /const to = oldProjectHref\(slug, location\.search\);/);
  assert.match(app, /return <Navigate to=\{to\} replace \/>;/);
  assert.doesNotMatch(app, /\bProjectPage\b|pages\/project"/);
  const ajustes = await readFile(new URL("../ui/src/components/corriente/ajustes.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(ajustes, /\?pagina/);
  assert.equal(existsSync(new URL("../ui/src/pages/project.tsx", import.meta.url)), false);
});
