// PLA-I110-2: which screen an address in the code opens. "/listas/nueva" opens /listas/nueva before /listas/[id];
// "/listas/${id}" (a HOLE from scan.ts) opens /listas/[id]. Next's [x], [...x], [[...x]] and React Router's :x and *
// are all understood.
import { HOLE } from "./scan.js";
import { isDynamic } from "./places.js";

export function routeMatcher(routes: string[]): (address: string) => string | null {
  const compiled = routes
    .map((route) => {
      const segs = route.split("/").filter(Boolean);
      const body = segs
        .map((s) => {
          if (/^\[\[\.\.\..+\]\]$/.test(s)) return "(?:/.+)?";
          if (/^\[\.\.\..+\]$/.test(s) || s === "*") return "/.+";
          if (isDynamic(s)) return "/[^/]+";
          return "/" + s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\?$/, "");
        })
        .join("");
      const dynamic = segs.filter(isDynamic).length;
      return { route, re: new RegExp(`^${body || "/"}/?$`), dynamic, length: segs.length };
    })
    // Fixed segments win over dynamic ones; among equals, the longer route.
    .sort((a, b) => a.dynamic - b.dynamic || b.length - a.length);
  return (address) => {
    // A hole only stands for a whole segment of a route, never for a fixed one.
    const fixedOk = (route: string) => {
      const a = address.split("/");
      const r = route.split("/");
      return a.every((s, i) => !s.includes(HOLE) || r[i] === undefined || isDynamic(r[i]!) || r[i]!.startsWith("[..."));
    };
    for (const c of compiled) if (c.re.test(address) && fixedOk(c.route)) return c.route;
    return null;
  };
}
