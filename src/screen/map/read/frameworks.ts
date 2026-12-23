// PLA-I110-2: which kind of app a repo holds, and where. A Next app with an app/ folder (app/ or src/app/, at the top or
// in a workspace folder such as apps/web/), or an app that uses React Router. Anything else has no screens the reader
// knows how to read.
import path from "node:path/posix";
import { parseJsonc, type RepoView } from "./view.js";

export type AppKind = { framework: "next-app"; root: string; appDir: string } | { framework: "react-router"; root: string } | null;

const NEXT_PAGE = /^(.*?)(src\/)?app\/(?:.*\/)?page\.(tsx|jsx|ts|js)$/;

async function deps(view: RepoView, pkg: string): Promise<Record<string, unknown>> {
  const json = parseJsonc((await view.read(pkg)) ?? "") as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> } | null;
  return { ...json?.devDependencies, ...json?.dependencies };
}

const skip = (p: string): boolean => /(^|\/)(node_modules|\.next|dist|build|out|coverage|\.git)\//.test(p);

export async function detectApp(view: RepoView): Promise<AppKind> {
  const pkgs = [...view.paths].filter((p) => (p === "package.json" || p.endsWith("/package.json")) && !skip(p)).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  // Next: the package that has next and the most pages in its app folder.
  let best: { root: string; appDir: string; pages: number } | null = null;
  for (const pkg of pkgs) {
    const root = pkg === "package.json" ? "" : pkg.slice(0, -"package.json".length);
    if (!("next" in (await deps(view, pkg)))) continue;
    for (const appDir of [`${root}app/`, `${root}src/app/`]) {
      let pages = 0;
      for (const p of view.paths) if (p.startsWith(appDir) && NEXT_PAGE.test(p) && !skip(p)) pages++;
      if (pages && (!best || pages > best.pages)) best = { root, appDir, pages };
    }
  }
  if (best) return { framework: "next-app", root: best.root, appDir: best.appDir };
  for (const pkg of pkgs) {
    const d = await deps(view, pkg);
    if ("react-router" in d || "react-router-dom" in d) return { framework: "react-router", root: pkg === "package.json" ? "" : path.dirname(pkg) + "/" };
  }
  return null;
}
