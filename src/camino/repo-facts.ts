// PLA-I79: what an environment's branch on GitHub says about how it deploys, read from the code that branch really
// runs (never the local folder, which may be behind). One tree call and a bounded number of file reads per branch,
// cached by the branch's head commit: a branch that did not move is not read again.
//   migrations  the migration files on that branch (tool, folder, count and names)                         (I79-2/4/5)
//   migrate_in  where a migration command runs: the host's build, the app's start command, a manual
//               workflow, or docs that say it is done by hand; each with the file and line as evidence        (I79-2/3)
//   health      health routes the code serves (/api/health…)                                                    (I79-7)
//   vars        variable names the code reads (process.env.X, import.meta.env.X), with the files that read them (I79-8)
//   hosting     files that name a host (vercel.json, netlify.toml, fly.toml, render.yaml…)                       (I79-12)
// Names and paths only; a variable's value is never read (it is not in the code).
import type { GhApi } from "./github.js";
import { limited } from "./github.js";

import type { Evidence, RepoFacts, RepoRead } from "./types.js";
export type { Evidence, RepoFacts, RepoRead };

const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");

// ---- migrations
const MIGRATION_DIRS = ["drizzle/migrations", "drizzle", "prisma/migrations", "supabase/migrations", "db/migrations", "migrations"];
export function migrationsIn(paths: string[], pkg: Record<string, any> | null): RepoFacts["migrations"] {
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  for (const d of MIGRATION_DIRS) {
    const names = d.startsWith("prisma")
      ? paths.filter((p) => p.startsWith(`${d}/`) && p.endsWith("/migration.sql") && p.split("/").length === d.split("/").length + 2).map((p) => p.split("/").at(-2)!)
      : paths.filter((p) => p.startsWith(`${d}/`) && p.split("/").length === d.split("/").length + 1 && p.endsWith(".sql")).map((p) => p.split("/").at(-1)!.replace(/\.sql$/, ""));
    if (!names.length) continue;
    const tool = d.startsWith("prisma") ? "prisma" : d.startsWith("drizzle") || deps["drizzle-kit"] ? "drizzle" : d.startsWith("supabase") ? "supabase" : deps.knex ? "knex" : null;
    return { dir: d, count: names.length, tool, names: names.sort() };
  }
  return null;
}

// ---- where a migration runs
/** A command or call that applies migrations, for the usual tools. */
export const MIGRATE_CMD =
  /\b(prisma\s+migrate\s+deploy|drizzle-kit\s+(migrate|push)|migrate:deploy|db:migrate|db:deploy|knex\s+migrate:latest|supabase\s+db\s+push|sequelize(-cli)?\s+db:migrate|typeorm\s+migration:run|node-pg-migrate\s+up|migrate-on-deploy|migrator\.migrate|runMigrations?\s*\(|\bmigrate\s*\(\s*(db|client|drizzle))/i;
const SCRIPT_FILE = /(?:^|\s)(?:node|tsx|ts-node|bun|deno run|sh|bash|npx tsx)\s+(?:--?[\w-]+\s+)*([\w./-]+\.(?:m?[jt]s|cjs|sh))\b/g;
const RUN_SCRIPT = /(?:npm\s+run|pnpm(?:\s+run)?|yarn(?:\s+run)?|bun\s+run)\s+([\w:.-]+)/g;
const line = (text: string, re: RegExp): string | null => {
  const l = text.split("\n").find((x) => re.test(x));
  return l ? l.trim().slice(0, 140) : null;
};

/** Follows a package.json script through the scripts and files it runs (two levels), to the line that migrates. */
async function migrateIn(command: string | null, label: string, scripts: Record<string, string>, read: (p: string) => Promise<string | null>, seen = new Set<string>(), depth = 0): Promise<Evidence | null> {
  if (!command || depth > 3) return null;
  if (MIGRATE_CMD.test(command)) return { file: label, line: command.trim().slice(0, 140) };
  for (const m of command.matchAll(RUN_SCRIPT)) {
    const name = m[1]!;
    if (seen.has(`s:${name}`) || !scripts[name]) continue;
    seen.add(`s:${name}`);
    const hit = await migrateIn(scripts[name]!, `package.json › ${name}`, scripts, read, seen, depth + 1);
    if (hit) return hit;
  }
  for (const m of command.matchAll(SCRIPT_FILE)) {
    const file = m[1]!.replace(/^\.\//, "");
    if (seen.has(`f:${file}`)) continue;
    seen.add(`f:${file}`);
    const text = await read(file);
    if (!text) continue;
    const l = line(text, MIGRATE_CMD);
    if (l) return { file, line: l };
    // A script that runs another script (execSync("npm run migrate:deploy")).
    for (const r of text.matchAll(RUN_SCRIPT)) {
      const name = r[1]!;
      if (scripts[name] && !seen.has(`s:${name}`)) {
        seen.add(`s:${name}`);
        const hit = await migrateIn(scripts[name]!, `package.json › ${name}`, scripts, read, seen, depth + 1);
        if (hit) return { file, line: `${line(text, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))) ?? name} → ${hit.file}: ${hit.line}`.slice(0, 140) };
      }
    }
  }
  return null;
}

// ---- health routes
const HEALTH = /^(?:src\/)?(?:app|pages)\/(?:.*\/)?api\/(health|healthz|healthcheck|status|salud|ping|ready|live)(?:\/route|\/index)?\.(?:ts|js|tsx|jsx|mjs)$/;
export function healthRoutes(paths: string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    const m = HEALTH.exec(p);
    if (!m) continue;
    // Route groups (folder) and private folders _x do not show in the URL.
    const seg = p.replace(/^(?:src\/)?(?:app|pages)\//, "").split("/").slice(0, -1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("_"));
    const url = `/${[...seg, ...(p.match(/\/route\.|\/index\./) ? [] : [m[1]!])].join("/")}`;
    out.add(url.replace(/\/+/g, "/"));
  }
  return [...out].sort((a, b) => a.length - b.length);
}

// ---- variables the code reads
const VAR_RE = /\b(?:process\.env|import\.meta\.env|Deno\.env\.get\(|Bun\.env)(?:\.([A-Z][A-Z0-9_]{1,63})|\[\s*["'`]([A-Z][A-Z0-9_]{1,63})["'`]\s*\]|\(\s*["'`]([A-Z][A-Z0-9_]{1,63})["'`])/g;
const DESTRUCT_RE = /(?:const|let|var)\s*\{([^}]{1,600})\}\s*=\s*(?:process\.env|import\.meta\.env)\b/g;
/** PLA-I79-8: names the code reads with a fallback or only behind a check (?? / || / ? / && / if (…)): optional. */
export function guardedIn(text: string, names: string[]): string[] {
  return names.filter((n) => {
    const v = `(?:process\\.env|import\\.meta\\.env)(?:\\.${n}\\b|\\[\\s*["'\`]${n}["'\`]\\s*\\])`;
    return new RegExp(`${v}\\s*(?:\\?\\?|\\|\\||\\?(?!\\.)|&&)|if\\s*\\(\\s*!?\\s*${v}\\s*\\)`).test(text);
  });
}
export function varsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(VAR_RE)) out.add((m[1] ?? m[2] ?? m[3])!);
  for (const m of text.matchAll(DESTRUCT_RE)) for (const part of m[1]!.split(",")) {
    const n = part.split(/[:=]/)[0]!.trim();
    if (/^[A-Z][A-Z0-9_]{1,63}$/.test(n)) out.add(n);
  }
  return [...out];
}
const SOURCE = /\.(?:m?[jt]sx?|cjs|mts|cts|svelte|vue|astro)$/;
const SKIP = /(?:^|\/)(?:node_modules|dist|build|out|\.next|coverage|vendor|public|\.turbo|\.vercel|generated)\//;
export const TEST_FILE = /(?:^|\/)(?:e2e|tests?|__tests__|playwright|cypress|spec)\/|\.(?:test|spec|e2e)\.[a-z]+$|(?:^|\/)(?:playwright|vitest|jest|cypress)\.config\./;
const FILE_MAX = 400;
const BLOB_MAX = 200_000;
/** The files worth reading for variables, most likely first: env schemas and config, then server code, then the rest. */
export function varFiles(tree: { path: string; size: number; sha?: string }[]): { pick: string[]; total: number } {
  const all = tree.filter((t) => SOURCE.test(t.path) && !SKIP.test(t.path) && t.size <= BLOB_MAX);
  const rank = (p: string) => (/(?:^|\/)env\b|\benv\.|config/i.test(p) ? 0 : /(?:^|\/)(?:lib|server|api|auth|db|middleware|instrumentation|app\/api)\b/i.test(p) ? 1 : TEST_FILE.test(p) ? 3 : 2);
  const sorted = [...all].sort((a, b) => rank(a.path) - rank(b.path) || a.path.length - b.path.length);
  return { pick: sorted.slice(0, FILE_MAX).map((t) => t.path), total: all.length };
}

// ---- hosting files
const HOSTS: [RegExp, string][] = [
  [/^vercel\.json$/, "vercel"],
  [/^netlify\.toml$/, "netlify"],
  [/^fly\.toml$/, "fly"],
  [/^render\.ya?ml$/, "render"],
  [/^railway\.(json|toml)$/, "railway"],
  [/^wrangler\.(toml|jsonc?)$/, "cloudflare"],
];

export function envNames(text: string): string[] {
  const out: string[] = [];
  for (const l of text.split("\n")) {
    const m = l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && !out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}

/** The facts from a branch's file list and a reader of its files (pure but for read: tests pass a map). */
/** prev: the last read of this branch; a file whose blob did not change since is not read again (its names are kept). */
export async function factsFrom(branch: string, sha: string, tree: { path: string; size: number; sha?: string }[], read: (p: string) => Promise<string | null>, now: Date, prev?: RepoFacts | null): Promise<RepoFacts> {
  const paths = tree.map((t) => t.path);
  const has = new Set(paths);
  const cache = new Map<string, Promise<string | null>>();
  const get = (p: string) => {
    if (!has.has(p)) return Promise.resolve(null);
    if (!cache.has(p)) cache.set(p, read(p).catch(() => null));
    return cache.get(p)!;
  };
  let pkg: Record<string, any> | null = null;
  try {
    const t = await get("package.json");
    pkg = t ? JSON.parse(t) : null;
  } catch {
    pkg = null;
  }
  const scripts: Record<string, string> = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const hosting: RepoFacts["hosting"] = [];
  for (const p of paths) {
    const h = HOSTS.find(([re]) => re.test(p));
    if (!h) continue;
    let build: string | null = null;
    const text = await get(p);
    if (text && h[1] === "vercel") {
      try {
        build = (JSON.parse(text) as { buildCommand?: string }).buildCommand ?? null;
      } catch {
        build = null;
      }
    } else if (text) build = text.match(/^\s*(?:command|buildCommand|build_command)\s*=\s*["']([^"']+)["']/m)?.[1] ?? null;
    hosting.push({ file: p, host: h[1], build_command: build });
  }
  // The host's build: its own build command when a hosting file names one, else the package's build script.
  const hostBuild = hosting.find((h) => h.build_command);
  const build = hostBuild
    ? await migrateIn(hostBuild.build_command, `${hostBuild.file} › buildCommand`, scripts, get)
    : await migrateIn(scripts.build ? `npm run build` : null, "package.json › build", scripts, get);
  const start = await migrateIn(scripts.start ? "npm run start" : null, "package.json › start", scripts, get);
  // A workflow someone starts by hand that migrates, or docs that say it is done by hand.
  let manual: Evidence | null = null;
  for (const p of paths.filter((x) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(x)).slice(0, 12)) {
    const t = await get(p);
    if (t && /\bworkflow_dispatch\b/.test(t) && !/\bpush\s*:/.test(t)) {
      const l = line(t, MIGRATE_CMD);
      if (l) {
        manual = { file: p, line: l };
        break;
      }
    }
  }
  if (!manual)
    for (const p of paths.filter((x) => /^(README|DEPLOY|docs\/[^/]*(deploy|release|migra|despliegue)[^/]*)\.md$/i.test(x)).slice(0, 6)) {
      const t = await get(p);
      const l = t && line(t, /(migra|migrate)[^\n]{0,60}(a mano|by hand|manually|manualmente)|(a mano|by hand|manually|manualmente)[^\n]{0,60}(migra|migrate)/i);
      if (l) {
        manual = { file: p, line: l };
        break;
      }
    }
  // Variables.
  const vf = varFiles(tree);
  const blobOf = new Map(tree.map((t) => [t.path, t.sha ?? null]));
  const known = prev?.var_blobs ?? {};
  const var_blobs: Record<string, { names: string[]; guarded: string[] }> = {};
  const texts = await limited(
    6,
    vf.pick.map((p) => async () => {
      const blob = blobOf.get(p);
      if (blob && known[blob]) return { p, found: known[blob]!, blob };
      const t = await get(p);
      if (!t) return { p, found: null, blob };
      const names = varsIn(t);
      return { p, found: { names, guarded: guardedIn(t, names) }, blob };
    }),
  );
  const byName = new Map<string, Set<string>>();
  const guarded = new Set<string>();
  for (const { p, found, blob } of texts) {
    if (!found) continue;
    if (blob) var_blobs[blob] = found;
    for (const n of found.names) (byName.get(n) ?? byName.set(n, new Set()).get(n)!).add(p);
    for (const n of found.guarded) guarded.add(n);
  }
  const vars = [...byName.entries()]
    .map(([name, files]) => ({ name, files: [...files].sort().slice(0, 5), test_only: [...files].every((f) => TEST_FILE.test(f)), optional: guarded.has(name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const example = await get(".env.example");
  return {
    ok: true,
    branch,
    sha,
    read_at: now.toISOString(),
    migrations: migrationsIn(paths, pkg),
    migrate_in: { build, start, manual },
    health: healthRoutes(paths),
    vars,
    env_example: example ? envNames(example) : null,
    hosting,
    scanned: { read: vf.pick.length, total: vf.total },
    var_blobs,
  };
}

/** Reads one branch at one commit through GitHub. */
export async function readRepoFacts(api: GhApi, repo: string, branch: string, sha: string, now: Date, prev?: RepoFacts | null): Promise<RepoRead> {
  const R = `/repos/${enc(repo)}`;
  let tree: { path: string; size: number }[];
  try {
    const r = await api.call("GET", `${R}/git/trees/${sha}?recursive=1`);
    if (r.status === 404) return { ok: false, branch, error: "no_branch" };
    if (r.status !== 200) return { ok: false, branch, error: "network" };
    const j = (await r.json()) as { tree: { path: string; type: string; size?: number }[]; truncated?: boolean };
    tree = j.tree.filter((t) => t.type === "blob").map((t) => ({ path: t.path, size: t.size ?? 0, sha: (t as { sha?: string }).sha }));
    if (j.truncated && tree.length < 50) return { ok: false, branch, error: "too_big" };
  } catch {
    return { ok: false, branch, error: "network" };
  }
  const read = async (p: string): Promise<string | null> => {
    const r = await api.call("GET", `${R}/contents/${enc(p)}?ref=${sha}`);
    if (r.status !== 200) return null;
    const j = (await r.json()) as { content?: string; encoding?: string };
    return j.content && j.encoding === "base64" ? Buffer.from(j.content, "base64").toString("utf8") : null;
  };
  return factsFrom(branch, sha, tree, read, now, prev);
}

/** Each branch once, reusing the last read when the branch's head did not move. At most four branches. */
export async function readBranches(api: GhApi, repo: string, branches: { name: string; sha: string }[], prev: Record<string, RepoRead> | undefined, now: Date): Promise<Record<string, RepoRead>> {
  const out: Record<string, RepoRead> = {};
  for (const b of branches.slice(0, 4)) {
    const last = prev?.[b.name];
    out[b.name] = last && last.ok && last.sha === b.sha ? last : await readRepoFacts(api, repo, b.name, b.sha, now, last?.ok ? last : null);
  }
  return out;
}
