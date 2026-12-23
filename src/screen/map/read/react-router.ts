// PLA-I110-2: the screens of a React Router app, from its route declarations: route objects (createBrowserRouter,
// useRoutes, a RouteObject list), <Route path element> trees, and the route()/index()/layout() calls of a routes.ts.
// A screen's file is the component its route renders (element={<X />}, Component: X, lazy: () => import("./x")); a
// route that only wraps children is a layout, a root of each child screen.
import { parseSync } from "oxc-parser";
import type { Resolver } from "./resolve.js";
import type { RawScreen } from "./shape.js";
import { langOf, literal, propKey, SOURCE, walk } from "./scan.js";
import type { RepoView } from "./view.js";

type Node = { type: string; [k: string]: unknown };
type Decl = { path: string | null; index: boolean; comp: string | null; children: Decl[] };

const HINT = /createBrowserRouter|createHashRouter|createMemoryRouter|createRoutesFromElements|useRoutes|<Route[\s>]|RouteObject|@react-router\/dev\/routes/;
const ROUTE_KEYS = new Set(["path", "index", "element", "Component", "lazy", "children"]);
const isNode = (x: unknown): x is Node => !!x && typeof x === "object" && typeof (x as Node).type === "string";

export async function reactRouterScreens(view: RepoView, root: string, resolve: Resolver): Promise<{ screens: RawScreen[]; routerFiles: string[] }> {
  const byRoute = new Map<string, RawScreen>();
  const routerFiles: string[] = [];
  const files = [...view.paths].filter((p) => p.startsWith(root) && SOURCE.test(p) && !/(^|\/)(node_modules|dist|build|test|tests|__tests__|e2e)\/|\.(test|spec|d)\.[a-z]+$/.test(p)).sort();
  for (const file of files) {
    const text = await view.read(file);
    if (!text || !HINT.test(text)) continue;
    let program: unknown;
    try {
      program = parseSync(file, text, { lang: langOf(file), sourceType: "module" }).program;
    } catch {
      continue;
    }
    const names = importedNames(program);
    const fileOf = (spec: string | null): string | null => (spec === null ? null : resolve(file, spec));
    const compOf = (n: unknown): string | null => {
      if (!isNode(n)) return null;
      if (n.type === "JSXExpressionContainer") return compOf(n.expression);
      if (n.type === "JSXElement") {
        const id = (n.openingElement as Node).name as Node;
        return id.type === "JSXIdentifier" ? componentFile(id.name as string) : null;
      }
      if (n.type === "Identifier") return componentFile(n.name as string);
      if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") {
        let spec: string | null = null;
        walk(n.body, (x) => {
          if (x.type === "ImportExpression" && spec === null) spec = literal(x.source);
        });
        return fileOf(spec);
      }
      return null;
    };
    // A component imported from another file is that file; one written here is this file.
    const componentFile = (name: string): string | null => (names.has(name) ? fileOf(names.get(name)!) : /^[A-Z]/.test(name) ? file : null);

    const decls: Decl[] = [];
    const visit = (x: unknown): void => {
      if (Array.isArray(x)) return x.forEach(visit);
      if (!isNode(x)) return;
      if (x.type === "ArrayExpression" && isRouteArray(x)) {
        decls.push(...objectRoutes(x, compOf));
        return;
      }
      if (x.type === "JSXElement" && jsxName(x) === "Route") {
        decls.push(jsxRoute(x, compOf));
        return;
      }
      if (x.type === "CallExpression" && isConfigCall(x)) {
        const d = configRoute(x, file, resolve);
        if (d) decls.push(d);
        return;
      }
      for (const [k, v] of Object.entries(x)) if (k !== "type" && v && typeof v === "object") visit(v);
    };
    visit(program);
    if (!decls.length) continue;
    routerFiles.push(file);
    for (const s of flatten(decls, "/", [], file)) if (!byRoute.has(s.route)) byRoute.set(s.route, s);
  }
  return { screens: [...byRoute.values()], routerFiles };
}

/** Local name → module specifier, for imports and for `const X = lazy(() => import("./x"))`. */
function importedNames(program: unknown): Map<string, string> {
  const out = new Map<string, string>();
  walk(program, (n) => {
    if (n.type === "ImportDeclaration") {
      const src = literal(n.source);
      if (src !== null) for (const s of n.specifiers as Node[]) out.set((s.local as Node).name as string, src);
    } else if (n.type === "VariableDeclarator" && isNode(n.id) && n.id.type === "Identifier" && n.init) {
      let spec: string | null = null;
      walk(n.init, (x) => {
        if (x.type === "ImportExpression" && spec === null) spec = literal(x.source);
      });
      if (spec !== null) out.set(n.id.name as string, spec);
    }
  });
  return out;
}

function isRouteArray(a: Node): boolean {
  const els = (a.elements as unknown[]).filter((e): e is Node => isNode(e) && e.type !== "SpreadElement");
  return els.length > 0 && els.every((e) => e.type === "ObjectExpression" && (e.properties as Node[]).some((p) => p.type === "Property" && ROUTE_KEYS.has(propKey(p) ?? "")) && (e.properties as Node[]).some((p) => p.type === "Property" && ["path", "index", "children"].includes(propKey(p) ?? "")));
}

function objectRoutes(a: Node, compOf: (n: unknown) => string | null): Decl[] {
  return (a.elements as Node[]).filter((e) => isNode(e) && e.type === "ObjectExpression").map((o) => {
    const props = new Map<string, unknown>();
    for (const p of o.properties as Node[]) if (p.type === "Property") props.set(propKey(p) ?? "", p.value);
    const kids = props.get("children");
    const idx = props.get("index");
    return {
      path: literal(props.get("path")),
      index: isNode(idx) && idx.type === "Literal" && idx.value === true,
      comp: compOf(props.get("element")) ?? compOf(props.get("Component")) ?? compOf(props.get("lazy")),
      children: isNode(kids) && kids.type === "ArrayExpression" ? objectRoutes(kids, compOf) : [],
    };
  });
}

const jsxName = (x: Node): string | null => {
  const n = (x.openingElement as Node).name as Node;
  return n.type === "JSXIdentifier" ? (n.name as string) : null;
};

function jsxRoute(x: Node, compOf: (n: unknown) => string | null): Decl {
  const attrs = new Map<string, Node | null>();
  for (const a of (x.openingElement as Node).attributes as Node[]) if (a.type === "JSXAttribute" && (a.name as Node).type === "JSXIdentifier") attrs.set((a.name as Node).name as string, a.value as Node | null);
  const p = attrs.get("path");
  const idx = attrs.get("index");
  return {
    path: p ? (literal(p) ?? (p.type === "JSXExpressionContainer" ? literal(p.expression) : null)) : null,
    index: attrs.has("index") && (idx === null || (isNode(idx) && idx.type === "JSXExpressionContainer" && isNode(idx.expression) && idx.expression.value === true)),
    comp: compOf(attrs.get("element")) ?? compOf(attrs.get("Component")),
    children: (x.children as Node[]).filter((c) => c.type === "JSXElement" && jsxName(c) === "Route").map((c) => jsxRoute(c, compOf)),
  };
}

// React Router's routes.ts: route("path", "file", [children]), index("file"), layout("file", [children]), prefix("p", [children]).
const CONFIG = new Set(["route", "index", "layout", "prefix"]);
function isConfigCall(x: Node): boolean {
  const c = x.callee as Node;
  const args = x.arguments as unknown[];
  return c.type === "Identifier" && CONFIG.has(c.name as string) && args.length > 0 && literal(args[0]) !== null;
}

function configRoute(x: Node, file: string, resolve: Resolver): Decl | null {
  const kind = (x.callee as Node).name as string;
  const args = x.arguments as unknown[];
  const kids = (n: unknown): Decl[] =>
    isNode(n) && n.type === "ArrayExpression" ? (n.elements as Node[]).filter((e) => isNode(e) && e.type === "CallExpression" && isConfigCall(e)).map((e) => configRoute(e, file, resolve)).filter((d): d is Decl => !!d) : [];
  // Its files are named from the app folder (the routes.ts's own folder).
  const at = (spec: string | null) => (spec === null ? null : resolve(file, spec.startsWith(".") ? spec : `./${spec}`));
  if (kind === "index") return { path: null, index: true, comp: at(literal(args[0])), children: [] };
  if (kind === "route") return { path: literal(args[0]), index: false, comp: at(literal(args[1])), children: kids(args[2]) };
  if (kind === "layout") return { path: null, index: false, comp: at(literal(args[0])), children: kids(args[1]) };
  return { path: literal(args[0]), index: false, comp: null, children: kids(args[1]) };
}

function join(parent: string, p: string): string {
  const full = p.startsWith("/") ? p : `${parent.replace(/\/$/, "")}/${p}`;
  return full.replace(/\/+/g, "/").replace(/(.)\/$/, "$1") || "/";
}

function flatten(decls: Decl[], parent: string, layouts: string[], routerFile: string): RawScreen[] {
  const out: RawScreen[] = [];
  for (const d of decls) {
    const full = d.path ? join(parent, d.path) : parent;
    if (full.split("/").pop() === "*") continue; // a catch-all is the not-found page, not an address
    if (d.children.length) {
      const inner = d.comp ? [...layouts, d.comp] : layouts;
      if (d.path && d.comp && !d.children.some((c) => c.index || !c.path)) out.push(screen(full, d.comp, layouts, routerFile));
      out.push(...flatten(d.children, full, inner, routerFile));
    } else if (d.index || d.path) out.push(screen(full, d.comp, layouts, routerFile));
  }
  return out;
}

const screen = (route: string, comp: string | null, layouts: string[], routerFile: string): RawScreen => ({ route, file: comp ?? routerFile, roots: comp ? [comp, ...layouts] : [...layouts], layouts });
