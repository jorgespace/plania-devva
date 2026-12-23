// PLA-I110-2: «Leer el mapa del código». Reads an app's map from the files of one commit, without running anything: which
// framework it uses, its screens, and the shape around them (shape.ts). A repo with no Next app folder and no React
// Router is read as «sin pantallas».
import type { MapInput } from "../store.js";
import { detectApp } from "./frameworks.js";
import { ImportGraph } from "./graph.js";
import { nextScreens } from "./next.js";
import { reactRouterScreens } from "./react-router.js";
import { makeResolver } from "./resolve.js";
import { shapeMap } from "./shape.js";
import type { RepoView } from "./view.js";

export { gitView } from "./view.js";

export async function readApp(view: RepoView): Promise<MapInput> {
  const kind = await detectApp(view);
  if (!kind) return { status: "sin_pantallas" };
  const resolve = await makeResolver(view, kind.root);
  const graph = new ImportGraph(view, resolve);
  if (kind.framework === "next-app") {
    const { screens, rootLayout } = nextScreens(view.paths, kind.appDir);
    return shapeMap(graph, kind.framework, screens, rootLayout ? [rootLayout] : []);
  }
  const { screens, routerFiles } = await reactRouterScreens(view, kind.root, resolve);
  return shapeMap(graph, kind.framework, screens, routerFiles);
}
