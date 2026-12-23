// PLA-I115-2: the map reader follows a link built by a helper function (href={ceremonyPath(id)}), in the same file or
// imported, with the helper's parameters as a value of the route. Filmia's Quinielas page links to each ceremony so.
import assert from "node:assert/strict";
import { test } from "node:test";

const { readApp } = await import("../src/screen/map/read/index.js");
const { scanSource, HOLE, nameToken } = await import("../src/screen/map/read/scan.js");
type RepoView = import("../src/screen/map/read/view.js").RepoView;
const memoryView = (files: Record<string, string>): RepoView => ({ paths: new Set(Object.keys(files)), read: async (f) => files[f] ?? null });

test("I115-2: a helper's address keeps its parameters as values, and a call to it names the helper", () => {
  const f = scanSource(
    "rutas.ts",
    [
      "export const ceremonyPath = (id: string) => `/quinielas/${id}`;",
      "export function grupoPath(id: string, tab = 'x') { return `/quinielas/grupo/${id}`; }",
      "const BASE = '/retos';",
      "export const retoPath = (id) => `${BASE}/${id}`;",
      "export function noAddress(n) { return n.name; }",
      "export const id = '/no-soy-el-parametro';",
    ].join("\n"),
  );
  assert.equal(f.consts.ceremonyPath, `/quinielas/${HOLE}`);
  assert.equal(f.consts.grupoPath, `/quinielas/grupo/${HOLE}`);
  assert.equal(f.consts.retoPath, `${nameToken("BASE")}/${HOLE}`);
  assert.equal(f.consts.noAddress, undefined, "returns no address");
  const page = scanSource("p.tsx", "export default function P({ e }) { return <a href={ceremonyPath(e.info.id)}>x</a>; }");
  assert.deepEqual(page.targets, [nameToken("ceremonyPath")]);
});

test("I115-2: a page that links through an imported helper links to that screen", async () => {
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "x", dependencies: { next: "16.0.0", react: "19.0.0" } }),
    "tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }`,
    "src/app/layout.tsx": "export default function L({ children }) { return <html><body>{children}</body></html>; }",
    "src/app/page.tsx": "import Link from 'next/link';\nexport default function H() { return <Link href=\"/quinielas\">Q</Link>; }",
    "src/lib/rutas.ts": "export const ceremonyPath = (ceremonyId: string) => `/quinielas/${ceremonyId}`;\nexport function retoPath(id: string) { return `/retos/${id}`; }",
    "src/app/quinielas/page.tsx":
      "import Link from 'next/link';\nimport { ceremonyPath, retoPath } from '@/lib/rutas';\nexport default function Q({ list }) { return <>{list.map((e) => <Link key={e.id} href={ceremonyPath(e.id)}>{e.name}</Link>)}<Link href={retoPath('1')}>r</Link></>; }",
    "src/app/quinielas/[ceremonia]/page.tsx": "export default function C() { return <p>c</p>; }",
    "src/app/retos/[id]/page.tsx": "export default function R() { return <p>r</p>; }",
  };
  const m = await readApp(memoryView(files));
  assert.equal(m.status, "ok");
  const links = m.status === "ok" ? m.links!.filter((l) => l.from === "/quinielas").map((l) => l.to).sort() : [];
  assert.deepEqual(links, ["/quinielas/[ceremonia]", "/retos/[id]"]);
});
