// PLA-I110-2: one source file, parsed with oxc (a real parser, not a regex over the text): the modules it imports and
// the addresses it sends people to. An address is a string the code navigates with: a JSX href= or to=, an object's
// href or to (a menu's config), or the first argument of push / replace / redirect / navigate. A template literal keeps
// its fixed text and marks each ${…} with HOLE, which matches any one segment of a route. A name (href={LISTAS_PATH},
// `${BASE}/nueva`) is kept as a NAME token and filled in from the file's own constants or the one it imports it from
// (graph.ts), so an app that keeps its addresses in constants still shows its links.
import { parseSync } from "oxc-parser";

export const HOLE = "\u0001";
const NAME = "\u0002";
export const nameToken = (name: string): string => `${NAME}${name}${NAME}`;
export const NAME_TOKEN = new RegExp(`${NAME}([^${NAME}]+)${NAME}`, "g");

export type FileFacts = {
  /** Import specifiers as written: static, re-exports, import() and require(). */
  imports: string[];
  /** Addresses in source order as written: fixed text, HOLEs and NAME tokens (cleaned up by graph.ts). */
  targets: string[];
  /** The addresses of redirect() calls and <Navigate to>: where the file sends people without a click. */
  redirects: string[];
  /** Top-level string constants (const X = "/a" or `${Y}/b`), by name. */
  consts: Record<string, string>;
  /** Imported names: local name → [module specifier, the name it is exported as ("default" for a default import)]. */
  names: Record<string, [string, string]>;
};

export const emptyFacts = (): FileFacts => ({ imports: [], targets: [], redirects: [], consts: {}, names: {} });

const LINK_ATTRS = new Set(["href", "to"]);
// A menu's config names its addresses with these keys ({ title, url, icon }), or a key ending in href or url
// ({ getHref: () => "/wallets" }).
const LINK_PROPS = new Set(["href", "to", "url", "link"]);
const REDIRECTS = new Set(["redirect", "permanentRedirect"]);
const NAV_CALLS = new Set(["push", "replace", "redirect", "permanentRedirect", "navigate", "prefetch"]);
export const SOURCE = /\.(tsx|ts|jsx|js|mjs|cjs|mts|cts)$/;

export const langOf = (file: string): "tsx" | "ts" | "jsx" => (file.endsWith(".tsx") ? "tsx" : /\.(ts|mts|cts)$/.test(file) ? "ts" : "jsx");

type Node = { type: string; [k: string]: unknown };
const isNode = (x: unknown): x is Node => !!x && typeof x === "object" && typeof (x as Node).type === "string";

/** Parses one file; a file oxc cannot make sense of gives what it could read (oxc recovers), never a throw. */
export function scanSource(file: string, text: string): FileFacts {
  let program: unknown;
  try {
    program = parseSync(file, text, { lang: langOf(file), sourceType: "module" }).program;
  } catch {
    return emptyFacts();
  }
  const imports: string[] = [];
  const targets: string[] = [];
  const redirects: string[] = [];
  const consts: Record<string, string> = {};
  const names: Record<string, [string, string]> = {};
  for (const st of ((program as Node).body as Node[]) ?? []) {
    const decl = st.type === "ExportNamedDeclaration" && isNode(st.declaration) ? st.declaration : st;
    // PLA-I115-2: a helper that builds an address (function ceremonyPath(id) { return `/quinielas/${id}` }) is kept like a
    // constant, so a call to it (href={ceremonyPath(x)}) is filled in with its address.
    if (decl.type === "FunctionDeclaration" && isNode(decl.id)) {
      const v = helperAddress(decl);
      if (v !== undefined) consts[decl.id.name as string] = v;
      continue;
    }
    if (decl.type !== "VariableDeclaration" || decl.kind !== "const") continue;
    for (const d of decl.declarations as Node[]) {
      const id = d.id as Node;
      const init = d.init as Node | null;
      const isFn = isNode(init) && (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression");
      const [v] = id.type !== "Identifier" ? [] : isFn ? [helperAddress(init)] : addresses(init);
      if (v !== undefined) consts[id.name as string] = v;
    }
  }
  let owner: string | null = null;
  walk(program, (n) => {
    if (n.type === "JSXOpeningElement") owner = (n.name as Node).type === "JSXIdentifier" ? ((n.name as Node).name as string) : null;
    switch (n.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration":
      case "ImportExpression": {
        const s = literal(n.source);
        if (s === null) break;
        imports.push(s);
        if (n.type === "ImportDeclaration")
          for (const sp of n.specifiers as Node[]) {
            const local = (sp.local as Node).name as string;
            if (sp.type === "ImportDefaultSpecifier") names[local] = [s, "default"];
            else if (sp.type === "ImportSpecifier") names[local] = [s, ((sp.imported as Node).name as string | undefined) ?? literal(sp.imported) ?? local];
          }
        break;
      }
      case "CallExpression": {
        const name = calleeName(n.callee);
        const args = n.arguments as unknown[];
        if (name === "require" && args.length === 1) {
          const s = literal(args[0]);
          if (s !== null) imports.push(s);
        } else if (name && NAV_CALLS.has(name)) {
          targets.push(...addresses(args[0]));
          if (REDIRECTS.has(name)) redirects.push(...addresses(args[0]));
        }
        break;
      }
      case "JSXAttribute": {
        const attr = n.name as Node;
        if (attr.type === "JSXIdentifier" && LINK_ATTRS.has(attr.name as string)) {
          const v = n.value as Node | null;
          const found = addresses(v?.type === "JSXExpressionContainer" ? v.expression : v);
          targets.push(...found);
          if (owner === "Navigate") redirects.push(...found);
        }
        break;
      }
      case "Property": {
        const key = propKey(n);
        if (key && (LINK_PROPS.has(key) || /(href|url)$/i.test(key))) targets.push(...addresses(n.value));
        break;
      }
    }
  });
  return { imports, targets, redirects, consts, names };
}

/** Every node, depth first in source order. */
export function walk(root: unknown, visit: (n: Node) => void): void {
  const stack: unknown[] = [root];
  while (stack.length) {
    const x = stack.pop();
    if (Array.isArray(x)) {
      for (let i = x.length - 1; i >= 0; i--) stack.push(x[i]);
      continue;
    }
    if (!isNode(x)) continue;
    visit(x);
    const kids: unknown[] = [];
    for (const [k, v] of Object.entries(x)) if (k !== "type" && v && typeof v === "object") kids.push(v);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
}

export function literal(x: unknown): string | null {
  if (!isNode(x)) return null;
  if (x.type === "Literal" && typeof x.value === "string") return x.value;
  if (x.type === "TemplateLiteral" && (x.expressions as unknown[]).length === 0) return ((x.quasis as Node[])[0]?.value as { cooked: string } | undefined)?.cooked ?? null;
  return null;
}

export function propKey(n: Node): string | null {
  const k = n.key as Node;
  if (!k) return null;
  if (k.type === "Identifier" && !n.computed) return k.name as string;
  return literal(k);
}

function calleeName(c: unknown): string | null {
  if (!isNode(c)) return null;
  if (c.type === "Identifier") return c.name as string;
  if (c.type === "MemberExpression" && !c.computed && isNode(c.property)) return (c.property.name as string) ?? null;
  return null;
}

/**
 * PLA-I115-2: the address a helper function returns: its expression body or the value of its one return statement, with
 * each of its parameters as a HOLE (so a parameter is never taken for a constant of the same name). Undefined when it
 * returns no address the reader can see.
 */
function helperAddress(fn: Node): string | undefined {
  let body = fn.body as Node | null;
  if (!isNode(body)) return undefined;
  if (body.type === "BlockStatement") {
    const returns = (body.body as Node[]).filter((x) => x.type === "ReturnStatement");
    if (returns.length !== 1 || !isNode(returns[0]!.argument)) return undefined;
    body = returns[0]!.argument as Node;
  }
  const [v] = addresses(body);
  if (v === undefined) return undefined;
  let out = v;
  for (const p of (fn.params as Node[] | undefined) ?? []) {
    const id = p.type === "AssignmentPattern" ? (p.left as Node) : p;
    if (id?.type === "Identifier") out = out.split(nameToken(id.name as string)).join(HOLE);
  }
  return out;
}

/** The addresses an expression can be: a string, a template, either side of a ?: or ||, or an object's pathname. */
function addresses(x: unknown): string[] {
  if (!isNode(x)) return [];
  switch (x.type) {
    // PLA-I115-2: a call to a named helper is that helper's address, filled in like a constant (graph.ts).
    case "CallExpression":
      return isNode(x.callee) && x.callee.type === "Identifier" ? [nameToken(x.callee.name as string)] : [];
    case "Literal":
      return typeof x.value === "string" ? [x.value] : [];
    case "Identifier":
      return [nameToken(x.name as string)];
    case "TemplateLiteral": {
      const quasis = (x.quasis as Node[]).map((q) => (q.value as { cooked: string | null }).cooked ?? "");
      const holes = (x.expressions as Node[]).map((e) => (e.type === "Identifier" ? nameToken(e.name as string) : HOLE));
      return [quasis.map((q, i) => q + (holes[i] ?? "")).join("")];
    }
    case "ConditionalExpression":
      return [...addresses(x.consequent), ...addresses(x.alternate)];
    case "LogicalExpression":
      return [...addresses(x.left), ...addresses(x.right)];
    case "ArrowFunctionExpression":
      return x.expression ? addresses(x.body) : [];
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      return addresses(x.expression);
    case "ObjectExpression": {
      const p = (x.properties as Node[]).find((q) => q.type === "Property" && propKey(q) === "pathname");
      return p ? addresses(p.value) : [];
    }
    default:
      return [];
  }
}

/** A filled-in address the map keeps: an app path, not an API call, a protocol-relative URL or a bare name. */
export const isAddress = (s: string): boolean => s.startsWith("/") && !s.startsWith("//") && !/^\/(api|_next)(\/|$)/.test(s);
export const cleanAddress = (s: string): string => s.replace(/[?#].*$/, "").replace(/(.)\/+$/, "$1") || "/";
