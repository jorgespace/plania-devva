#!/usr/bin/env node
// PLA-I98-3: measure the import loops in src. Runtime imports only (`import type` and `export type` are left out,
// as are dynamic import() calls). Prints each strongly connected group of files bigger than one, largest first, and
// how many imports each area pair holds inside it. `node scripts/import-loop.mjs --json` for a machine read.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(n) && !n.endsWith(".d.ts")) files.push(p);
  }
})(join(ROOT, "src"));

const IMPORT = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g;
const edges = new Map(files.map((f) => [f, new Set()]));
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(IMPORT)) {
    if (m[2]) continue; // import type / export type
    if (/^\{\s*(type\s+[\w$]+\s*,?\s*)+\}$/.test(m[3].trim())) continue; // import { type A, type B }
    const spec = m[4];
    if (!spec.startsWith(".")) continue;
    let to = resolve(dirname(f), spec.replace(/\.js$/, ".ts"));
    if (!existsSync(to)) to = to.replace(/\.ts$/, ".tsx");
    if (existsSync(to) && edges.has(to)) edges.get(f).add(to);
  }
}

// Tarjan's strongly connected components, iteratively.
let index = 0;
const idx = new Map(), low = new Map(), on = new Set(), stack = [], groups = [];
for (const start of files) {
  if (idx.has(start)) continue;
  const work = [[start, [...edges.get(start)], 0]];
  idx.set(start, index); low.set(start, index); index++; stack.push(start); on.add(start);
  while (work.length) {
    const top = work[work.length - 1];
    const [v, next] = top;
    if (top[2] < next.length) {
      const w = next[top[2]++];
      if (!idx.has(w)) {
        idx.set(w, index); low.set(w, index); index++; stack.push(w); on.add(w);
        work.push([w, [...edges.get(w)], 0]);
      } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    } else {
      work.pop();
      if (work.length) low.set(work[work.length - 1][0], Math.min(low.get(work[work.length - 1][0]), low.get(v)));
      if (low.get(v) === idx.get(v)) {
        const g = [];
        let w;
        do { w = stack.pop(); on.delete(w); g.push(w); } while (w !== v);
        if (g.length > 1) groups.push(g);
      }
    }
  }
}
groups.sort((a, b) => b.length - a.length);
const area = (f) => relative(join(ROOT, "src"), f).split(sep).slice(0, -1)[0] ?? "(src)";
const report = groups.map((g) => {
  const set = new Set(g);
  const pairs = {};
  for (const f of g) for (const t of edges.get(f)) if (set.has(t) && area(f) !== area(t)) pairs[`${area(f)} -> ${area(t)}`] = (pairs[`${area(f)} -> ${area(t)}`] ?? 0) + 1;
  const areas = {};
  for (const f of g) areas[area(f)] = (areas[area(f)] ?? 0) + 1;
  return { files: g.length, areas, pairs };
});
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else for (const r of report) console.log(`${r.files} files in one loop`, r.areas, Object.entries(r.pairs).sort((a, b) => b[1] - a[1]).slice(0, 12));
