// PLA-I82-21 (guided test 4): with four runs live, «Todo» stayed an empty skeleton and the same reads repeated about 52
// times in 30 s. Each live change invalidated its queries at once, and an invalidation cancels a read still in flight,
// so a read slower than the gap between changes never finished. Changes are now gathered and refreshed once per
// window, without cancelling a read on its way. These tests drive TanStack's real QueryClient.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

const { createRefresher, liveKeys, REFRESH_MS } = (await import(new URL("../ui/src/lib/refresco.ts", import.meta.url).href)) as typeof import("../ui/src/lib/refresco.js");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A slow read (like «Todo» under load) watched by a mounted view, and a burst of live changes every `gap` ms.
async function burst(opts: { readMs: number; gap: number; forMs: number; onChange: (qc: QueryClient) => void }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let fetches = 0;
  let firstDataAt: number | null = null;
  // When a refreshed read (not the first one) reached the view.
  let freshAt: number | null = null;
  const t0 = Date.now();
  const obs = new QueryObserver(qc, {
    queryKey: ["company-ficha", "tienda", "rows"],
    queryFn: async ({ signal }) => {
      fetches += 1;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, opts.readMs);
        signal.addEventListener("abort", () => {
          clearTimeout(t);
          reject(new DOMException("aborted", "AbortError"));
        });
      });
      return { read: fetches };
    },
  });
  const off = obs.subscribe((r) => {
    if (r.data && firstDataAt === null) firstDataAt = Date.now() - t0;
    if (r.data && r.data.read > 1 && freshAt === null) freshAt = Date.now() - t0;
  });
  const timer = setInterval(() => opts.onChange(qc), opts.gap);
  await wait(opts.forMs);
  clearInterval(timer);
  off();
  qc.clear();
  return { fetches, firstDataAt, freshAt };
}

test("PLA-I82-21: the old way (invalidate on every change, cancelling the read): a storm of reads and none lands", async () => {
  const r = await burst({ readMs: 300, gap: 100, forMs: 1500, onChange: (qc) => void qc.invalidateQueries({ queryKey: ["company-ficha", "tienda"] }) });
  assert.equal(r.freshAt, null, "every refresh is cancelled by the next change before it ends");
  assert.ok(r.fetches >= 10, `it started over and over (${r.fetches})`);
});

test("PLA-I82-21: through the refresher, «Todo» loads during the burst and is read about once per window", async () => {
  let refresher: ReturnType<typeof createRefresher> | null = null;
  const r = await burst({
    readMs: 300,
    gap: 100,
    forMs: 2000,
    onChange: (qc) => {
      refresher ??= createRefresher((queryKey) => void qc.invalidateQueries({ queryKey }, { cancelRefetch: false }), 250);
      refresher.add(liveKeys({ type: "task", project: "tienda", key: "TND-3" }));
    },
  });
  (refresher as ReturnType<typeof createRefresher> | null)?.cancel();
  assert.ok(r.firstDataAt !== null && r.firstDataAt < 1200, `loaded at ${r.firstDataAt} ms`);
  assert.ok(r.freshAt !== null && r.freshAt < 2000, `a refreshed read reached the view during the burst (${r.freshAt} ms)`);
  // 2 s of changes every 100 ms: 20 changes. One first read, then at most one per 250 ms window.
  assert.ok(r.fetches <= 1 + Math.ceil(2000 / 250), `read ${r.fetches} times for 20 changes`);
});

test("PLA-I82-21: a burst of changes refreshes each query once per window", async () => {
  const seen: string[] = [];
  const ticks: (() => void)[] = [];
  const r = createRefresher((k) => seen.push(JSON.stringify(k)), REFRESH_MS, { set: (fn) => (ticks.push(fn), ticks.length), clear: () => undefined });
  for (let i = 0; i < 40; i++) r.add(liveKeys({ type: i % 2 ? "task" : "project", project: "tienda", key: i % 2 ? "TND-1" : undefined }));
  assert.equal(seen.length, 0, "nothing inside the window");
  assert.equal(ticks.length, 1, "one window for the burst");
  ticks[0]!();
  assert.equal(new Set(seen).size, seen.length, "each query once");
  for (const k of ['["inbox"]', '["company"]', '["projects"]', '["logos"]', '["company-ficha","tienda"]', '["task","tienda","TND-1"]']) assert.ok(seen.includes(k), k);
  assert.equal(REFRESH_MS, 1000, "at most one refresh per view per second");
});

test("PLA-I82-21: logos and Marca only on a project change; the machine only on a footprint", () => {
  const s = (e: Parameters<typeof liveKeys>[0]) => liveKeys(e).map((k) => JSON.stringify(k));
  assert.equal(s({ type: "task", project: "x", key: "X-1" }).includes('["logos"]'), false);
  assert.ok(s({ type: "project", project: "x" }).includes('["logos"]'));
  assert.ok(s({ type: "footprint", project: "x" }).includes('["machine"]'));
});

test("PLA-I82-21: the live stream goes through the refresher and never cancels a read in flight", () => {
  const src = readFileSync(new URL("../ui/src/lib/live.tsx", import.meta.url), "utf8");
  assert.match(src, /createRefresher\(\(queryKey\) => void queryClient\.invalidateQueries\(\{ queryKey \}, \{ cancelRefetch: false \}\)\)/);
  const handler = src.slice(src.indexOf('addEventListener("change"'), src.indexOf("source.onerror"));
  assert.doesNotMatch(handler, /invalidateQueries/, "the change handler itself invalidates nothing directly");
  assert.match(src, /invalidateQueries\(undefined, \{ cancelRefetch: false \}\)/, "the reconnect catch-up does not cancel either");
});
