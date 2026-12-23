// PLA-I110-2: «Leer el mapa del código». A neutral shop app in two shapes (Next app router, React Router) is read from
// a fake git at one commit: every screen, its files through tsconfig paths and relative imports, the links between
// screens, the menu bar and the shared pieces. A repo with neither is «sin pantallas». A merge to the start branch, the
// sweep job and «Leer otra vez» store a new read with that commit. Reading only ever asks git for the tree and blobs.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { mapRead } = await import("../src/screen/map/store.js");
const { readApp } = await import("../src/screen/map/read/index.js");
type RepoView = import("../src/screen/map/read/view.js").RepoView;
const memoryView = (files: Record<string, string>): RepoView => ({ paths: new Set(Object.keys(files)), read: async (f) => files[f] ?? null });
const { scanSource, HOLE } = await import("../src/screen/map/read/scan.js");
const { makeResolver } = await import("../src/screen/map/read/resolve.js");
const { routeMatcher } = await import("../src/screen/map/read/match.js");
const places = await import("../src/screen/map/read/places.js");
const project = await import("../src/screen/map/project.js");
const { mapaJob } = await import("../src/jobs/mapa.js");
const { JOBS } = await import("../src/jobs/index.js");
const { forgetLogoLooks } = await import("../src/brand/logos.js");
type Git = import("../src/brand/logos.js").Git;

// ---------- the fixture apps ----------

const pkg = (deps: Record<string, string>) => JSON.stringify({ name: "tienda", dependencies: deps });

/** A shop on the Next app router: a home, a menu bar kept in a config, a part opened from the menu, a sign-in page,
 * an admin page and a page nothing links to. */
const NEXT_SHOP: Record<string, string> = {
  "package.json": pkg({ next: "16.0.0", react: "19.0.0" }),
  "tsconfig.json": `{
    // the app's paths
    "compilerOptions": { "strict": true, "paths": { "@/*": ["./src/*"], }, },
  }`,
  "src/app/layout.tsx": `import "./globals.css";\nimport { Barra } from "@/components/barra";\nexport default function L({ children }) { return <html><body>{children}<Barra /></body></html>; }`,
  "src/app/globals.css": "body { margin: 0 }",
  "src/components/barra.tsx": `import Link from "next/link";\nimport { NAV } from "@/lib/nav";\nexport function Barra() { return <nav>{NAV.map((i) => <Link key={i.href} href={i.href}>{i.label}</Link>)}</nav>; }`,
  "src/lib/nav.ts": `import { CESTA_PATH } from "./rutas";\nexport const NAV = [\n  { label: "Inicio", href: "/" },\n  { label: "Buscar", href: "/buscar" },\n  { label: "Cesta", href: CESTA_PATH },\n  { label: "Cuenta", href: "/cuenta" },\n];`,
  "src/lib/rutas.ts": `export const CESTA_PATH = "/cesta";\nexport const PRODUCTO = "/producto";`,
  "src/lib/precio.ts": `export const precio = (n: number) => n.toFixed(2);`,
  "src/components/tarjeta.tsx": `import Link from "next/link";\nimport { PRODUCTO } from "@/lib/rutas";\nexport function Tarjeta({ p }) { return <Link href={\`\${PRODUCTO}/\${p.id}\`}>{p.nombre}</Link>; }`,
  "src/app/page.tsx": `import { Tarjeta } from "@/components/tarjeta";\nexport default function Inicio() { return <Tarjeta p={{ id: 1 }} />; }`,
  "src/app/(tienda)/buscar/page.tsx": `import { Tarjeta } from "@/components/tarjeta";\nimport { precio } from "@/lib/precio";\nexport default function Buscar() { return <><Tarjeta p={{ id: 2 }} />{precio(1)}</>; }`,
  "src/app/(tienda)/producto/[id]/page.tsx": `import Link from "next/link";\nimport { Comprar } from "./comprar";\nimport { precio } from "../../../../lib/precio";\nexport default function Producto({ params }) { return <><Link href={\`/producto/\${params.id}/opiniones?orden=nuevas\`}>Opiniones</Link><Comprar />{precio(2)}</>; }`,
  "src/app/(tienda)/producto/[id]/comprar.tsx": `"use client";\nimport { useRouter } from "next/navigation";\nexport function Comprar() { const router = useRouter(); return <button onClick={() => router.push("/cesta")}>Comprar</button>; }`,
  "src/app/(tienda)/producto/[id]/opiniones/page.tsx": `export default function Opiniones() { return <p>opiniones</p>; }`,
  "src/app/(tienda)/producto/nuevo/page.tsx": `export default function Nuevo() { return <p>nuevo</p>; }`,
  "src/app/(tienda)/ofertas/page.tsx": `export default function Ofertas() { return <p>ofertas</p>; }`,
  "src/app/cesta/page.tsx": `import { redirect } from "next/navigation";\nimport { precio } from "@/lib/precio";\nexport default function Cesta({ user }) { if (!user) redirect("/entrar"); return <p>{precio(3)}</p>; }`,
  "src/app/cuenta/layout.tsx": `export default function C({ children }) { return <section>{children}</section>; }`,
  "src/app/cuenta/page.tsx": `import Link from "next/link";\nexport default function Cuenta() { return <Link href="/cuenta/pedidos">Mis pedidos</Link>; }`,
  "src/app/cuenta/pedidos/page.tsx": `import { precio } from "@/lib/precio";\nexport default function Pedidos() { return <p>{precio(4)}</p>; }`,
  "src/app/entrar/page.tsx": `export default function Entrar() { return <form />; }`,
  "src/app/admin/page.tsx": `import Link from "next/link";\nexport default function Admin() { return <Link href="/producto/nuevo">Nuevo producto</Link>; }`,
  // Not screens: a private folder, a parallel slot, an API route, a test.
  "src/app/_borradores/page.tsx": `export default function B() { return null; }`,
  "src/app/@modal/page.tsx": `export default function M() { return null; }`,
  "src/app/api/precio/route.ts": `export async function GET() { return Response.json({}); }`,
  "src/app/cesta/cesta.test.tsx": `import "./page";`,
};

/** The same shop on React Router: a route object list with a layout, an index, a lazy route and a catch-all. */
const ROUTER_SHOP: Record<string, string> = {
  "package.json": pkg({ "react-router-dom": "7.0.0", react: "19.0.0" }),
  "src/main.tsx": `import { createBrowserRouter, RouterProvider } from "react-router-dom";
import Marco from "./marco";
import Inicio from "./paginas/inicio";
import { Pedidos } from "./paginas/pedidos";
import Entrar from "./paginas/entrar";
const router = createBrowserRouter([
  { path: "/", element: <Marco />, children: [
    { index: true, element: <Inicio /> },
    { path: "pedidos", element: <Pedidos /> },
    { path: "pedidos/:id", lazy: () => import("./paginas/pedido") },
  ] },
  { path: "/entrar", Component: Entrar },
  { path: "*", element: <p>No existe</p> },
]);
export default function Main() { return <RouterProvider router={router} />; }`,
  "src/marco.tsx": `import { Outlet } from "react-router-dom";\nimport { Menu } from "./menu";\nexport default function Marco() { return <><Menu /><Outlet /></>; }`,
  "src/menu.tsx": `import { NavLink } from "react-router-dom";\nexport function Menu() { return <nav><NavLink to="/">Inicio</NavLink><NavLink to="/pedidos">Pedidos</NavLink></nav>; }`,
  "src/paginas/inicio.tsx": `export default function Inicio() { return <p>hola</p>; }`,
  "src/paginas/pedidos.tsx": `import { Link, useNavigate } from "react-router-dom";\nimport { Fila } from "../fila";\nexport function Pedidos({ p }) { const navigate = useNavigate(); if (!p) navigate("/entrar"); return <Link to={\`/pedidos/\${p.id}\`}><Fila /></Link>; }`,
  "src/paginas/pedido.tsx": `import { Fila } from "../fila";\nexport function Component() { return <Fila />; }`,
  "src/paginas/entrar.tsx": `export default function Entrar() { return <form />; }`,
  "src/fila.tsx": `export function Fila() { return <div />; }`,
};

/** React Router declared as JSX: <Routes><Route path element /></Routes>. */
const JSX_ROUTES: Record<string, string> = {
  "package.json": pkg({ "react-router": "7.0.0" }),
  "src/App.jsx": `import { Routes, Route } from "react-router";
import Home from "./Home";
import Ajustes from "./Ajustes";
export default function App() { return <Routes><Route path="/" element={<Home />} /><Route path="ajustes" element={<Ajustes />}><Route path="perfil" element={<Ajustes />} /></Route></Routes>; }`,
  "src/Home.jsx": `export default function Home() { return null; }`,
  "src/Ajustes.jsx": `export default function Ajustes() { return null; }`,
};

const NO_SCREENS: Record<string, string> = {
  "package.json": pkg({ express: "5.0.0" }),
  "src/index.ts": `import express from "express";\nexpress().listen(3000);`,
};

// ---------- a fake git over those files ----------

type Repo = { refs: Record<string, string>; commits: Record<string, Record<string, string>> };
const C1 = "1".repeat(40);
const C2 = "2".repeat(40);

function fakeGit(repo: Repo, calls: string[][] = []): Git {
  return async (_cwd, args) => {
    calls.push(args);
    const no = { code: 1, stdout: Buffer.alloc(0) };
    if (args[0] === "rev-parse") {
      const sha = repo.refs[args[3]!.replace("^{commit}", "")];
      return sha ? { code: 0, stdout: Buffer.from(sha) } : no;
    }
    if (args[0] === "ls-tree") {
      const files = repo.commits[args[4]!];
      return files ? { code: 0, stdout: Buffer.from(Object.entries(files).map(([p, b]) => `100644 blob ${"a".repeat(40)} ${Buffer.byteLength(b)}\t${p}`).join("\0") + "\0") } : no;
    }
    if (args[0] === "cat-file") {
      const [c, p] = args[2]!.split(/:(.+)/);
      const b = repo.commits[c!]?.[p!];
      return b !== undefined ? { code: 0, stdout: Buffer.from(b) } : no;
    }
    return no; // fetch: no origin in a test
  };
}

// ---------- the reader ----------

describe("reading a Next app", () => {
  test("finds every screen, its files, its links and the menu bar", async () => {
    const m = await readApp(memoryView(NEXT_SHOP));
    assert.equal(m.status, "ok");
    assert.equal(m.framework, "next-app");
    assert.equal(m.home, "/");
    const routes = m.screens!.map((s) => s.route).sort();
    assert.deepEqual(routes, ["/", "/admin", "/buscar", "/cesta", "/cuenta", "/cuenta/pedidos", "/entrar", "/ofertas", "/producto/[id]", "/producto/[id]/opiniones", "/producto/nuevo"]);
    const screen = (r: string) => m.screens!.find((s) => s.route === r)!;
    assert.equal(screen("/producto/[id]").file, "src/app/(tienda)/producto/[id]/page.tsx");
    // Files through the import graph: the page, its layouts, tsconfig paths, relative imports, styles.
    assert.deepEqual(screen("/producto/[id]").files, [
      "src/app/(tienda)/producto/[id]/comprar.tsx",
      "src/app/(tienda)/producto/[id]/page.tsx",
      "src/app/globals.css",
      "src/app/layout.tsx",
      "src/components/barra.tsx",
      "src/lib/nav.ts",
      "src/lib/precio.ts",
      "src/lib/rutas.ts",
    ]);
    assert.ok(screen("/cuenta/pedidos").files.includes("src/app/cuenta/layout.tsx"), "a section's layout is part of its screens");
    assert.ok(!screen("/cuenta/pedidos").files.includes("src/app/cuenta/page.tsx"));
    // Links: Link href (with a query), a template from a constant, router.push and redirect. The menu is not a link.
    const links = m.links!.map((l) => `${l.from} -> ${l.to}`).sort();
    assert.deepEqual(links, [
      "/ -> /producto/[id]",
      "/admin -> /producto/nuevo",
      "/buscar -> /producto/[id]",
      "/cesta -> /entrar",
      "/cuenta -> /cuenta/pedidos",
      "/producto/[id] -> /cesta",
      "/producto/[id] -> /producto/[id]/opiniones",
    ]);
    // The menu bar, read from the config the root layout's nav draws, in its order.
    const parts = Object.fromEntries(m.parts!.map((p) => [p.key, [p.place, p.menuOrder]]));
    assert.deepEqual(parts, {
      inicio: ["inicio", 0],
      buscar: ["barra", 1],
      cesta: ["barra", 2],
      cuenta: ["barra", 3],
      producto: ["abre", null],
      entrar: ["fuera", null],
      ofertas: ["fuera", null],
      admin: ["pocos", null],
    });
    assert.equal(screen("/producto/nuevo").part, "producto");
    assert.deepEqual(
      m.pieces!.map((p) => [p.file, p.name, p.routes.length]),
      [
        ["src/components/barra.tsx", "Barra", 11],
        ["src/components/tarjeta.tsx", "Tarjeta", 2],
      ],
    );
  });

  test("an app in a workspace folder, with app/ at its top, is read from there", async () => {
    const files: Record<string, string> = { "package.json": pkg({}) };
    for (const [f, t] of Object.entries(NEXT_SHOP)) files[`apps/web/${f.replace(/^src\/app\//, "app/")}`] = t;
    files["apps/web/tsconfig.json"] = `{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }`;
    const m = await readApp(memoryView(files));
    assert.equal(m.screens!.length, 11);
    assert.ok(m.screens!.find((s) => s.route === "/buscar")!.files.includes("apps/web/src/lib/precio.ts"));
  });

  test("a project with no Next app folder and no React Router has no screens", async () => {
    assert.deepEqual(await readApp(memoryView(NO_SCREENS)), { status: "sin_pantallas" });
    // A Next app with no app/ pages (the pages router) is not read either.
    assert.equal((await readApp(memoryView({ "package.json": pkg({ next: "15" }), "pages/index.tsx": "export default () => null" }))).status, "sin_pantallas");
  });
});

describe("reading a React Router app", () => {
  test("route objects: index, nested paths, lazy and Component, the layout's menu", async () => {
    const m = await readApp(memoryView(ROUTER_SHOP));
    assert.equal(m.status, "ok");
    assert.equal(m.framework, "react-router");
    assert.equal(m.home, "/");
    const by = Object.fromEntries(m.screens!.map((s) => [s.route, s]));
    assert.deepEqual(Object.keys(by).sort(), ["/", "/entrar", "/pedidos", "/pedidos/:id"]);
    assert.equal(by["/"]!.file, "src/paginas/inicio.tsx");
    assert.equal(by["/pedidos/:id"]!.file, "src/paginas/pedido.tsx");
    assert.equal(by["/entrar"]!.file, "src/paginas/entrar.tsx");
    assert.deepEqual(by["/pedidos"]!.files, ["src/fila.tsx", "src/marco.tsx", "src/menu.tsx", "src/paginas/pedidos.tsx"]);
    assert.ok(!by["/pedidos"]!.files.includes("src/main.tsx"), "the router file is not every screen's file");
    assert.deepEqual(m.links!.map((l) => `${l.from} -> ${l.to}`).sort(), ["/pedidos -> /entrar", "/pedidos -> /pedidos/:id"]);
    assert.deepEqual(
      m.parts!.map((p) => [p.key, p.place, p.menuOrder]),
      [
        ["inicio", "inicio", 0],
        ["pedidos", "barra", 1],
        ["entrar", "fuera", null],
      ],
    );
  });

  test("routes declared as <Route> elements", async () => {
    const m = await readApp(memoryView(JSX_ROUTES));
    assert.deepEqual(m.screens!.map((s) => [s.route, s.file]).sort((a, b) => a[0]!.localeCompare(b[0]!)), [
      ["/", "src/Home.jsx"],
      ["/ajustes", "src/Ajustes.jsx"],
      ["/ajustes/perfil", "src/Ajustes.jsx"],
    ]);
    // No menu bar found: the home stays inicio, every other part opens from somewhere.
    assert.deepEqual(m.parts!.map((p) => [p.key, p.place]), [
      ["inicio", "inicio"],
      ["ajustes", "abre"],
    ]);
  });
});

describe("the reader's parts", () => {
  test("a file is parsed, not searched: imports, addresses, redirects, constants", () => {
    const f = scanSource(
      "a.tsx",
      `import x, { A as B } from "./x"; export * from "./y"; const L = lazy(() => import("./z")); const r = require("./w");
      export const BASE = "/listas";
      const s = "/no-es-un-enlace";
      export default function P({ id, p }) { if (!id) redirect("/entrar"); return <>
        <Link href={\`\${BASE}/\${p.id}\`} /> <a href="https://fuera.example.com">x</a> <Navigate to="/hoy" />
        <Link href={{ pathname: "/cesta" }} /> {fetch("/api/precio")}
      </>; }`,
    );
    assert.deepEqual(f.imports, ["./x", "./y", "./z", "./w"]);
    assert.deepEqual(f.names, { x: ["./x", "default"], B: ["./x", "A"] });
    assert.equal(f.consts.BASE, "/listas");
    assert.equal(f.targets.length, 5); // redirect, the template, the external href, Navigate, the pathname
    assert.ok(f.targets.some((t) => t.includes(HOLE)), "an unknown part of a template is a hole");
    assert.deepEqual(f.redirects, ["/entrar", "/hoy"]);
    // A file oxc cannot parse gives nothing, never a throw.
    assert.deepEqual(scanSource("roto.ts", "export const = = ;").imports, []);
  });

  test("tsconfig paths, baseUrl, extends, relative imports and index files", async () => {
    const view = memoryView({
      "base.json": `{ "compilerOptions": { "baseUrl": "./src", "paths": { "~ui/*": ["componentes/*"] } } }`,
      "tsconfig.json": `{ "extends": "./base.json", /* nada más */ }`,
      "src/componentes/boton/index.tsx": "",
      "src/lib/util.ts": "",
      "src/app/page.tsx": "",
    });
    const r = await makeResolver(view, "");
    assert.equal(r("src/app/page.tsx", "~ui/boton"), "src/componentes/boton/index.tsx");
    assert.equal(r("src/app/page.tsx", "lib/util"), "src/lib/util.ts");
    assert.equal(r("src/app/page.tsx", "../lib/util.js"), "src/lib/util.ts");
    assert.equal(r("src/app/page.tsx", "react"), null);
    assert.equal(r("src/app/page.tsx", "../../../fuera"), null);
  });

  test("an address opens the most specific screen", () => {
    const match = routeMatcher(["/listas/[id]", "/listas/nueva", "/listas", "/docs/[...slug]", "/pedidos/:id", "/"]);
    assert.equal(match("/listas/nueva"), "/listas/nueva");
    assert.equal(match(`/listas/${HOLE}`), "/listas/[id]");
    assert.equal(match("/listas/42"), "/listas/[id]");
    assert.equal(match("/docs/a/b"), "/docs/[...slug]");
    assert.equal(match("/pedidos/7"), "/pedidos/:id");
    assert.equal(match("/"), "/");
    assert.equal(match(`/${HOLE}/nueva`), null, "a hole never stands for a fixed segment");
    assert.equal(match("/nada"), null);
  });

  test("names, keys and the menu-file rule", () => {
    assert.equal(places.partKeyOf("/producto/[id]"), "producto");
    assert.equal(places.partKeyOf("/"), "inicio");
    assert.equal(places.partKeyOf("/[tienda]/ofertas"), "ofertas");
    assert.equal(places.partName("para-ti"), "Para ti");
    assert.equal(places.pieceName("src/components/ProductCard.tsx"), "Product card");
    assert.equal(places.pieceName("src/components/boton/index.tsx"), "Boton");
    for (const f of ["src/components/bottom-nav.tsx", "src/lib/nav-items.ts", "src/components/Sidebar.tsx", "src/components/barra.tsx", "src/components/app-header.tsx"]) assert.ok(places.isNavFile(f), f);
    for (const f of ["src/components/table.tsx", "src/navegador/lista.tsx", "src/lib/canvas.ts"]) assert.ok(!places.isNavFile(f), f);
  });

  test("an app that keeps its screens under /app is grouped by the segment after it", () => {
    const keys = places.partKeys(["/", "/app", "/app/personas", "/app/personas/[id]", "/app/contratos", "/app/catalogo", "/admin"], "/");
    assert.deepEqual(Object.fromEntries(keys), { "/": "inicio", "/app": "app", "/app/personas": "personas", "/app/personas/[id]": "personas", "/app/contratos": "contratos", "/app/catalogo": "catalogo", "/admin": "admin" });
    // A real part with many screens is not a prefix.
    const tienda = places.partKeys(["/listas", "/listas/a", "/listas/b", "/listas/c", "/listas/d"], null);
    assert.ok([...tienda.values()].every((k) => k === "listas"));
  });

  test("the home page: «/», or the tab a landing page sends signed-in people to", () => {
    assert.equal(places.chooseHome(["/", "/hoy"], ["/", "/hoy"], ["/hoy"]), "/", "a «/» that is a tab stays the home");
    assert.equal(places.chooseHome(["/", "/hoy", "/consola"], ["/hoy", "/consola"], ["/consola", "/hoy"]), "/hoy", "the bar's first tab it sends to");
    assert.equal(places.chooseHome(["/", "/hoy"], null, ["/hoy"]), "/", "no menu: «/»");
    assert.equal(places.chooseHome(["/hoy", "/b"], ["/hoy", "/b"], []), "/hoy", "no «/»: the first tab");
    assert.equal(places.chooseHome(["/b"], null, []), null);
    const keys = places.partKeys(["/", "/hoy"], "/hoy");
    assert.equal(keys.get("/"), "portada", "the landing page is not the centre");
  });

  test("where parts sit, and the rule with no menu bar", () => {
    const screens = new Map([
      ["/", "inicio"],
      ["/buscar", "buscar"],
      ["/producto/[id]", "producto"],
      ["/entrar", "entrar"],
      ["/compartir/[token]", "compartir"],
      ["/admin", "admin"],
      ["/suelta", "suelta"],
    ]);
    const links = [{ from: "/buscar", to: "/producto/[id]" }];
    const withMenu = places.placeParts(screens, "/", ["/", "/buscar", "/admin"], links);
    assert.deepEqual(Object.fromEntries(withMenu.map((p) => [p.key, p.place])), { inicio: "inicio", buscar: "barra", admin: "barra", producto: "abre", entrar: "fuera", compartir: "fuera", suelta: "fuera" });
    assert.equal(withMenu.find((p) => p.key === "admin")!.menuOrder, 2, "a tab of the bar wins over admin-like");
    const noMenu = places.placeParts(screens, "/", null, links);
    assert.deepEqual(Object.fromEntries(noMenu.map((p) => [p.key, p.place])), { inicio: "inicio", buscar: "abre", admin: "pocos", producto: "abre", entrar: "fuera", compartir: "fuera", suelta: "abre" });
    assert.ok(noMenu.every((p) => p.place !== "barra"));
  });
});

// ---------- the read stored, and read again ----------

describe("the map read from the project's start branch", () => {
  let raw: TestDb;
  let handle: ReturnType<typeof makeDb>;
  let repo: Repo;
  let calls: string[][];
  const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
  const projectRow = async () => (await raw.query("select * from projects where slug = 'tienda'")).rows[0];

  before(async () => {
    raw = await resetTestDb();
    handle = makeDb();
  });
  after(async () => {
    project.setMapDeps({});
    await handle.close();
    await raw.end();
  });
  beforeEach(async () => {
    await raw.query("delete from projects");
    await raw.query(`insert into projects (slug, title, key_prefix, settings) values ('tienda', 'Tienda', 'TND', '{"start_branch":"principal","local":{"repo_path":"/nowhere/tienda"}}')`);
    repo = { refs: { principal: C1 }, commits: { [C1]: NEXT_SHOP } };
    calls = [];
    forgetLogoLooks();
    project.setMapDeps({ git: fakeGit(repo, calls) });
  });

  const byId = async () => {
    const r = await projectRow();
    return { ...r, settings: r.settings } as import("../src/db/schema.js").Project;
  };

  test("a read is stored with the commit it read, and the same commit is not read twice", async () => {
    const first = await project.readProjectMap(handle.db, await byId());
    assert.deepEqual(first, { status: "read", commit: C1, screens: 11 });
    const m = (await mapRead(handle.db, "tienda"))!;
    assert.equal(m.read?.commit, C1);
    assert.equal(m.read?.status, "ok");
    assert.equal(m.read?.screens.length, 11);
    assert.equal(m.read?.parts.find((p) => p.key === "cesta")?.place, "barra");
    assert.equal((await project.readProjectMap(handle.db, await byId())).status, "same");
  });

  test("a merge into the start branch triggers a new read stored with that commit", async () => {
    await project.readProjectMap(handle.db, await byId());
    // The merge lands: a new screen.
    repo.commits[C2] = { ...NEXT_SHOP, "src/app/(tienda)/ofertas/[id]/page.tsx": `export default function O() { return null; }` };
    repo.refs.principal = C2;
    const after = await project.mapAfterMerge(handle.db, await byId());
    assert.deepEqual(after, { status: "read", commit: C2, screens: 12 });
    const m = (await mapRead(handle.db, "tienda"))!;
    assert.equal(m.read?.commit, C2);
    assert.ok(m.read?.screens.some((s) => s.route === "/ofertas/[id]"));
    // The merge hook fetched the start branch first, so a merge made on GitHub is seen.
    assert.ok(calls.some((a) => a[0] === "fetch" && a.includes("+refs/heads/principal:refs/remotes/origin/principal")));
  });

  test("the GitHub poller reads the map again when a PR merges into the start branch", () => {
    const src = readFileSync(path.resolve(import.meta.dirname, "../src/jobs/github.ts"), "utf8");
    const at = src.indexOf('prEvent === "pr.merged" && pr.base.ref === startBranchOf(p.settings)');
    assert.ok(at > 0);
    assert.match(src.slice(at, at + 400), /mapAfterMerge\(db, p\)/);
  });

  test("the mapa job reads every project whose start branch moved", async () => {
    assert.ok(JOBS.includes(mapaJob));
    assert.deepEqual(await mapaJob.runOnce(handle.db, new Date()), { read: 1, failed: 0 });
    assert.deepEqual(await mapaJob.runOnce(handle.db, new Date()), { read: 0, failed: 0 }, "nothing moved");
    repo.commits[C2] = NO_SCREENS;
    repo.refs.principal = C2;
    assert.deepEqual(await mapaJob.runOnce(handle.db, new Date()), { read: 1, failed: 0 });
    const m = (await mapRead(handle.db, "tienda"))!;
    assert.deepEqual([m.read?.status, m.read?.commit, m.read?.screens.length], ["sin_pantallas", C2, 0]);
  });

  test("a project with no screens is stored as «sin pantallas», a project with no repo is left unread", async () => {
    repo.commits[C1] = NO_SCREENS;
    assert.equal((await project.readProjectMap(handle.db, await byId())).status, "read");
    assert.equal((await mapRead(handle.db, "tienda"))?.read?.status, "sin_pantallas");
    await raw.query("delete from app_maps");
    repo.refs = {};
    assert.equal((await project.readProjectMap(handle.db, await byId())).status, "no_repo");
    assert.equal((await mapRead(handle.db, "tienda"))?.read, null);
    await raw.query(`update projects set settings = '{"local":{"no_code":true}}'`);
    assert.equal((await project.readProjectMap(handle.db, await byId())).status, "no_repo");
  });

  test("«Leer otra vez»: POST …/mapa/leer reads now, even at the same commit", async () => {
    let res = await app.request("/api/company/projects/tienda/mapa/leer", { method: "POST", headers: owner() });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { slug: string; read: { commit: string; screens: unknown[] } };
    assert.equal(body.read.commit, C1);
    assert.equal(body.read.screens.length, 11);
    const before = (await raw.query("select read_at from app_maps")).rows[0].read_at;
    await new Promise((r) => setTimeout(r, 5));
    res = await app.request("/api/company/projects/tienda/mapa/leer", { method: "POST", headers: owner() });
    assert.equal(res.status, 200);
    assert.notEqual((await raw.query("select read_at from app_maps")).rows[0].read_at.getTime(), before.getTime(), "read again");
    res = await app.request("/api/company/projects/nada/mapa/leer", { method: "POST", headers: owner() });
    assert.equal(res.status, 404);
    repo.refs = {};
    res = await app.request("/api/company/projects/tienda/mapa/leer", { method: "POST", headers: owner() });
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as { error: string }).error, "MAP_NO_REPO");
    res = await app.request("/api/company/projects/tienda/mapa/leer", { method: "POST" });
    assert.ok(res.status === 401 || res.status === 403);
  });

  test("reading never starts the app: git is only asked for the branch, the tree and file contents", async () => {
    await project.readProjectMap(handle.db, await byId(), { force: true, fetch: true });
    const asked = new Set(calls.map((a) => a[0]));
    assert.deepEqual([...asked].sort((a, b) => a!.localeCompare(b!)), ["cat-file", "fetch", "ls-tree", "rev-parse"]);
    // And nothing in the reader can start a process: no child_process, no shell, no package manager.
    const dir = path.resolve(import.meta.dirname, "../src/screen/map");
    const sources = [...readdirSync(dir).map((f) => path.join(dir, f)), ...readdirSync(path.join(dir, "read")).map((f) => path.join(dir, "read", f))].filter((f) => f.endsWith(".ts"));
    for (const f of sources) {
      const text = readFileSync(f, "utf8");
      assert.doesNotMatch(text, /child_process|execFile|spawn\(|\bnpm\b|\bpnpm\b|next dev|\bvite\b/, path.basename(f));
    }
  });
});
