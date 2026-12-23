// PLA-I110-2: an import specifier to a file of the repo, the way the app's bundler would find it: relative paths, the
// tsconfig's paths (with its extends, inside the repo) and baseUrl, an extension or an index file. A package from
// node_modules, or anything outside the repo, resolves to null: the map only follows the app's own files.
import path from "node:path/posix";
import { parseJsonc, type RepoView } from "./view.js";

const EXTS = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".mts", ".cts"];

type Paths = { dir: string; baseUrl: string | null; paths: [string, string[]][] };

export type Resolver = (from: string, spec: string) => string | null;

/** The resolver for an app whose root is `root` ("" for the repo's top, else "apps/web/"). */
export async function makeResolver(view: RepoView, root: string): Promise<Resolver> {
  const cfg = await readTsconfig(view, [`${root}tsconfig.json`, `${root}jsconfig.json`, "tsconfig.json"]);
  const file = (p: string): string | null => {
    if (p.startsWith("../") || p.includes("/node_modules/") || p.startsWith("node_modules/")) return null;
    if (view.paths.has(p)) return p;
    // An ESM TypeScript import names the .js it will become.
    const bare = p.replace(/\.(m|c)?jsx?$/, "");
    for (const e of EXTS) if (view.paths.has(bare + e)) return bare + e;
    for (const e of EXTS) if (view.paths.has(`${p}/index${e}`)) return `${p}/index${e}`;
    return null;
  };
  return (from, spec) => {
    if (spec.startsWith(".")) return file(path.join(path.dirname(from), spec));
    if (spec.startsWith("/")) return null;
    if (cfg) {
      for (const [pattern, targets] of cfg.paths) {
        const star = pattern.indexOf("*");
        const hit = star < 0 ? (spec === pattern ? "" : null) : spec.startsWith(pattern.slice(0, star)) && spec.endsWith(pattern.slice(star + 1)) ? spec.slice(star, spec.length - (pattern.length - star - 1)) : null;
        if (hit === null) continue;
        for (const t of targets) {
          const r = file(path.join(cfg.baseUrl ?? cfg.dir, t.replace("*", hit)));
          if (r) return r;
        }
      }
      if (cfg.baseUrl) return file(path.join(cfg.baseUrl, spec));
    }
    return null;
  };
}

async function readTsconfig(view: RepoView, candidates: string[]): Promise<Paths | null> {
  for (const c of candidates) {
    if (!view.paths.has(c)) continue;
    const out: Paths = { dir: dirOf(c), baseUrl: null, paths: [] };
    // extends is followed inside the repo, nearest first: a child's paths and baseUrl win over its parent's.
    const seen = new Set<string>();
    let at: string | null = c;
    while (at && !seen.has(at) && view.paths.has(at)) {
      seen.add(at);
      const json = parseJsonc((await view.read(at)) ?? "") as { extends?: unknown; compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } } | null;
      const o = json?.compilerOptions;
      const dir = dirOf(at);
      if (o?.baseUrl !== undefined && out.baseUrl === null) out.baseUrl = path.join(dir, o.baseUrl);
      if (o?.paths && !out.paths.length) {
        out.paths = Object.entries(o.paths).filter(([, v]) => Array.isArray(v));
        // paths resolve from baseUrl when there is one, else from the file that declares them.
        if (o.baseUrl === undefined) out.dir = dir;
      }
      const ext = typeof json?.extends === "string" && json.extends.startsWith(".") ? path.join(dir, json.extends) : null;
      at = ext ? (ext.endsWith(".json") ? ext : `${ext}.json`) : null;
    }
    // The longest fixed prefix first, as TypeScript picks.
    out.paths.sort((a, b) => b[0].indexOf("*") - a[0].indexOf("*") || b[0].length - a[0].length);
    return out;
  }
  return null;
}

const dirOf = (f: string): string => {
  const d = path.dirname(f);
  return d === "." ? "" : d;
};
