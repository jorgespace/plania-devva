// PLA-I82-20 (guided test 4): the screen kept old state after the owner acted. After saving Motores the view showed
// the old motors; after «Pasar a Lista» the card kept «Está en Backlog»; an accepted delivery was still offered; right
// after publishing it still said there were changes to publish. Each action now reads again what the open view shows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

const { afterAction, refreshAfter } = (await import(new URL("../ui/src/lib/refresco.ts", import.meta.url).href)) as typeof import("../ui/src/lib/refresco.js");
const keys = (a: Parameters<typeof afterAction>[0], key?: string) => afterAction(a, "tienda", key).map((k) => JSON.stringify(k));

// The reads each view of the four actions is drawn from (their queryKey in ui/src).
const VIEW = {
  motores: ['["company"]', '["company-project","tienda"]', '["equipo","tienda"]', '["puesto","tienda"]'],
  "a-lista": ['["company"]', '["company-ficha","tienda"]', '["task","tienda","TND-4"]', '["idea","tienda"]'],
  aceptar: ['["company"]', '["inbox"]', '["company-ficha","tienda"]', '["task","tienda"]', '["idea","tienda"]', '["panel-pulso","tienda"]'],
  publicar: ['["company"]', '["inbox"]', '["release"]', '["camino","tienda"]', '["panel-pulso","tienda"]', '["company-ficha","tienda"]'],
} as const;

test("PLA-I82-20: each of the four actions reads again every query its view is drawn from", () => {
  for (const [action, want] of Object.entries(VIEW)) {
    const got = keys(action as keyof typeof VIEW, "TND-4");
    for (const k of want) assert.ok(got.includes(k), `${action} refreshes ${k}`);
  }
});

test("PLA-I82-20: with a real query client, the open step card and the list read again after «Pasar a Lista»", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  let status = "Backlog";
  const reads: Record<string, number> = {};
  const watch = (queryKey: readonly unknown[]) => {
    const o = new QueryObserver(qc, {
      queryKey,
      queryFn: async () => {
        reads[JSON.stringify(queryKey)] = (reads[JSON.stringify(queryKey)] ?? 0) + 1;
        return { status };
      },
    });
    const off = o.subscribe(() => undefined);
    return { o, off };
  };
  const card = watch(["task", "tienda", "TND-4"]);
  const list = watch(["company-ficha", "tienda", "rows"]);
  const other = watch(["company-ficha", "otro", "rows"]);
  await new Promise((r) => setTimeout(r, 20));
  status = "Ready";
  await refreshAfter(qc, "a-lista", "tienda", "TND-4");
  assert.equal((card.o.getCurrentResult().data as { status: string }).status, "Ready", "the card no longer says Backlog");
  assert.equal((list.o.getCurrentResult().data as { status: string }).status, "Ready");
  assert.equal(reads['["company-ficha","otro","rows"]'], 1, "another project's list is not read again");
  for (const x of [card, list, other]) x.off();
  qc.clear();
});

test("PLA-I82-20: the four call sites use it", () => {
  const src = (f: string) => readFileSync(new URL(`../ui/src/${f}`, import.meta.url), "utf8");
  assert.match(src("pages/corriente.tsx"), /await refreshAfter\(client, "motores", p\.slug\)/, "Motores waits for the new motors before «Guardado»");
  assert.match(src("components/corriente/agente.tsx"), /refreshAfter\(client, "motores", p\.slug\)/);
  assert.match(src("components/corriente/acts.ts"), /await refreshAfter\(client, "a-lista", slug, key\)/);
  assert.match(src("components/corriente/acts.ts"), /refreshAfter\(client, "aceptar", v\.d\.project\)/);
  assert.match(src("components/corriente/hojas.tsx"), /refreshAfter\(client, "publicar", p\.slug\)/);
  assert.match(src("components/release-step.tsx"), /refreshAfter\(queryClient, "publicar", item\.project\)/);
});
