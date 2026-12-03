// PLA-I3-10 (Video de prueba): the delivery card's clip block, built by a pure function from the server's read and
// rendered with react-dom/server (no browser, fake data). The words live in ui/src/lib/video-prueba.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

(globalThis as { React?: unknown }).React = React;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const vp = await load("lib/video-prueba.ts");
const player = await load("components/corriente/video-prueba.tsx");
const h = React.createElement;
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

type Json = Record<string, any>;
const CAPTION = "Cuando yo pago un pedido, veo el recibo con mi nombre";
const side = (n: number, s: string) => ({ url: `/api/projects/tienda/world/TND-1/clips/c1/${n}/${s}.png`, width: 64, height: 40 });
const clip = (patch: Json = {}): Json => ({
  id: "c1",
  behaviour_id: "b1",
  caption: CAPTION,
  duration_ms: 4000,
  frames: [
    { ms: 1500, old: side(0, "old"), new: side(0, "new") },
    { ms: 2500, old: side(1, "old"), new: side(1, "new") },
  ],
  recorded_at: "2026-12-03T10:00:00Z",
  by_verifier: true,
  current: true,
  others: { ok: 3, total: 3 },
  ...patch,
});
const read = (clips: Json[], on = true) => ({ key: "TND-1", on, clips });

test("I3-10 #3: the clip block carries the owner's words, old left failing, new right passing, the reviewer line and «Nada más cambió»", () => {
  const [b] = vp.clipBlocks(read([clip()]), "es");
  assert.equal(b.caption, CAPTION, "the caption is the behaviour's own text, unchanged");
  assert.equal(b.left, "Antes: falla");
  assert.equal(b.right, "Ahora: funciona");
  assert.equal(b.reviewed, "Lo revisó otro agente, no el que lo construyó");
  assert.equal(b.others, "Nada más cambió: 3 de 3 siguen bien");
  assert.equal(b.othersOk, true);
  assert.equal(b.length, "4 s");
  assert.deepEqual(b.starts, [0, 1500]);
  assert.equal(b.durationMs, 4000);
  assert.equal(b.title, "Video de prueba");
  // In English, the same block.
  const [en] = vp.clipBlocks(read([clip()]), "en");
  assert.equal(en.reviewed, "Checked by another agent, not the one that built it");
  assert.equal(en.caption, CAPTION, "the owner's words are never translated or rewritten");
});

test("I3-10 #3: «Nada más cambió» is not invented: no count, no line; fewer than all, said plainly", () => {
  assert.equal(vp.clipBlocks(read([clip({ others: null })]), "es")[0].others, null);
  assert.equal(vp.clipBlocks(read([clip({ others: { ok: 0, total: 0 } })]), "es")[0].others, null);
  const some = vp.clipBlocks(read([clip({ others: { ok: 1, total: 2 } })]), "es")[0];
  assert.equal(some.others, "Ojo: solo 1 de 2 siguen bien");
  assert.equal(some.othersOk, false);
});

test("I3-10 #3: no block without the world, for a clip that no longer proves the behaviour, or one with no frames", () => {
  assert.deepEqual(vp.clipBlocks(null), []);
  assert.deepEqual(vp.clipBlocks(read([clip()], false)), []);
  assert.deepEqual(vp.clipBlocks(read([clip({ current: false })])), []);
  assert.deepEqual(vp.clipBlocks(read([clip({ by_verifier: false })])), []);
  assert.deepEqual(vp.clipBlocks(read([clip({ frames: [] })])), []);
});

test("I3-10 #2: playback walks the frames by their timings and stops on the last", () => {
  const [b] = vp.clipBlocks(read([clip()]), "es");
  assert.deepEqual([0, 1499, 1500, 3999, 4000, 99_999].map((ms) => vp.frameAt(b, ms)), [0, 0, 1, 1, 1, 1]);
});

test("I3-10 #2/#3: the player renders old on the left and new on the right, with every line, from the block", () => {
  const [b] = vp.clipBlocks(read([clip()]), "es");
  const html = renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(player.ClipPlayer, { b })));
  const oldAt = html.indexOf('data-side="old"');
  const newAt = html.indexOf('data-side="new"');
  assert.ok(oldAt > 0 && newAt > oldAt, "old comes first (left), new second (right)");
  assert.ok(html.includes("/clips/c1/0/old.png") && html.includes("/clips/c1/0/new.png"));
  const t = text(html);
  for (const line of [CAPTION, "Antes: falla", "Ahora: funciona", "Lo revisó otro agente, no el que lo construyó", "Nada más cambió: 3 de 3 siguen bien", "Cuadro 1 de 2"]) assert.ok(t.includes(line), `${line} in ${t}`);
});

test("I3-10 #3: the card's clip words live in ui/src/lib, not in the component; the card mounts the block", () => {
  const src = readFileSync(new URL("../ui/src/components/corriente/video-prueba.tsx", import.meta.url), "utf8");
  for (const words of ["Lo revisó", "Nada más cambió", "Antes: falla", "Ahora: funciona"]) assert.ok(!src.includes(words), `${words} is not spelled in the component`);
  const card = readFileSync(new URL("../ui/src/components/corriente/entrega.tsx", import.meta.url), "utf8");
  assert.match(card, /<VideoPrueba slug=\{p\.slug\} taskKey=\{d\.ref\} \/>/);
});
