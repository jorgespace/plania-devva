// PLA-I110-2: the screens of a Next app router app. A screen is a page file; its address drops route groups "(x)";
// private folders "_x", parallel slots "@x" and intercepted routes "(.)x" are not addresses of their own. A screen's
// roots are its page and the layout, template, loading, error and not-found files of every folder above it.
import path from "node:path/posix";
import type { RawScreen } from "./shape.js";

const PAGE = /^page\.(tsx|jsx|ts|js)$/;
const FRAME = /^(layout|template|loading|error|not-found)\.(tsx|jsx|ts|js)$/;

export function nextScreens(paths: Set<string>, appDir: string): { screens: RawScreen[]; rootLayout: string | null } {
  const frames = new Map<string, string[]>();
  for (const p of paths) {
    if (!p.startsWith(appDir) || !FRAME.test(path.basename(p))) continue;
    const d = path.dirname(p);
    frames.set(d, [...(frames.get(d) ?? []), p].sort());
  }
  const byRoute = new Map<string, RawScreen>();
  for (const p of [...paths].sort()) {
    if (!p.startsWith(appDir) || !PAGE.test(path.basename(p))) continue;
    const segs = p.slice(appDir.length).split("/").slice(0, -1);
    if (segs.some((s) => s.startsWith("_") || s.startsWith("@") || /^\(\.{1,3}\)/.test(s))) continue;
    const route = "/" + segs.filter((s) => !/^\(.*\)$/.test(s)).join("/");
    if (byRoute.has(route)) continue;
    const roots = [p];
    let dir = path.dirname(p);
    for (;;) {
      roots.push(...(frames.get(dir) ?? []));
      if (`${dir}/` === appDir || !dir.startsWith(appDir.slice(0, -1))) break;
      dir = path.dirname(dir);
    }
    byRoute.set(route, { route, file: p, roots, layouts: roots.filter((r) => r !== p) });
  }
  const rootLayout = (frames.get(appDir.slice(0, -1)) ?? []).find((f) => path.basename(f).startsWith("layout.")) ?? null;
  return { screens: [...byRoute.values()], rootLayout };
}
