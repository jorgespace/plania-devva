// PLA-273 (live guided test, 2026-12-05): Compañía's project page said «Reconectando» for about an hour and its Panel
// kept «Nada por publicar» after a release became ready, until a reload. The live stream now opens again on its own
// when it closes or goes silent, says when the screen has been without it long enough (with a reload), reads the open
// views again meanwhile, and a project-wide change (a release) refreshes the reads the Panel takes from Camino.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { createLiveStream, backoffOf, LIVE_TIMING, CONNECTING, OPEN, CLOSED } = (await import(new URL("../ui/src/lib/live-stream.ts", import.meta.url).href)) as typeof import("../ui/src/lib/live-stream.js");
const { liveKeys } = (await import(new URL("../ui/src/lib/refresco.ts", import.meta.url).href)) as typeof import("../ui/src/lib/refresco.js");

class FakeSource {
  readyState = CONNECTING;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;
  private listeners = new Map<string, ((msg: { data?: unknown }) => void)[]>();
  addEventListener(type: string, fn: (msg: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.readyState = CLOSED;
  }
  fire(type: string, data?: string) {
    if (type === "ready") this.readyState = OPEN;
    for (const fn of this.listeners.get(type) ?? []) fn({ data });
  }
  fail(readyState: number) {
    this.readyState = readyState;
    this.onerror?.({});
  }
}

function harness() {
  let now = 1_000_000;
  const sources: FakeSource[] = [];
  const statuses: { live: boolean; stale: boolean }[] = [];
  const log = { ready: 0, catchUp: 0, changes: [] as string[] };
  let pending: (() => void) | null = null;
  const stream = createLiveStream({
    open: () => {
      const s = new FakeSource();
      sources.push(s);
      return s;
    },
    now: () => now,
    timer: { set: (fn) => ((pending = fn), 1), clear: () => (pending = null) },
    onStatus: (s) => statuses.push(s),
    onReady: () => void (log.ready += 1),
    onChange: (d) => void log.changes.push(d),
    onCatchUp: () => void (log.catchUp += 1),
  });
  // Moves the clock tick by tick (the real timer fires every tickMs).
  const advance = (ms: number) => {
    const end = now + ms;
    while (now + LIVE_TIMING.tickMs <= end) {
      now += LIVE_TIMING.tickMs;
      const fn = pending;
      pending = null;
      fn?.();
    }
    now = end;
  };
  const last = () => statuses[statuses.length - 1]!;
  return { stream, sources, statuses, log, advance, last, current: () => sources[sources.length - 1]! };
}

test("PLA-273: live once the server says ready; a change reaches the screen", () => {
  const h = harness();
  h.stream.start();
  assert.equal(h.sources.length, 1, "one stream on start");
  assert.deepEqual(h.last(), { live: false, stale: false });
  h.current().fire("ready");
  assert.deepEqual(h.last(), { live: true, stale: false });
  assert.equal(h.log.ready, 1, "the ready catches up on what was missed");
  h.current().fire("change", '{"type":"task","project":"x","key":"X-1"}');
  assert.deepEqual(h.log.changes, ['{"type":"task","project":"x","key":"X-1"}']);
});

test("PLA-273: a stream the browser gives up on (CLOSED) opens again on its own, with a growing wait", () => {
  const h = harness();
  h.stream.start();
  h.current().fire("ready");
  h.current().fail(CLOSED);
  assert.deepEqual(h.last(), { live: false, stale: false });
  assert.equal(h.sources.length, 1, "not at once");
  h.advance(LIVE_TIMING.tickMs);
  assert.equal(h.sources.length, 2, "opened again after the first wait (1 s, seen at the next look)");
  h.current().fail(CLOSED);
  h.advance(LIVE_TIMING.tickMs);
  assert.equal(h.sources.length, 3, "second wait is 2 s");
  h.current().fire("ready");
  assert.deepEqual(h.last(), { live: true, stale: false }, "back to live: «En vivo»");
  assert.equal(h.log.ready, 2, "and it catches up");
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((a) => backoffOf(a)), [1_000, 2_000, 5_000, 10_000, 30_000, 30_000]);
});

test("PLA-273: the browser's own retry (an error while CONNECTING) is left alone", () => {
  const h = harness();
  h.stream.start();
  h.current().fire("ready");
  h.current().fail(CONNECTING);
  assert.equal(h.last().live, false);
  h.advance(LIVE_TIMING.tickMs * 2);
  assert.equal(h.sources.length, 1, "no second stream on top of the browser's retry");
  h.current().fire("ready");
  assert.equal(h.last().live, true);
});

test("PLA-273: a live stream that goes silent past two pings is dead: it is closed and opened again", () => {
  const h = harness();
  h.stream.start();
  h.current().fire("ready");
  h.advance(25_000);
  h.current().fire("ping");
  h.advance(50_000);
  assert.equal(h.last().live, true, "a ping keeps it live");
  h.advance(LIVE_TIMING.silenceMs);
  assert.equal(h.sources[0]!.closed, true, "the silent one is closed");
  assert.ok(h.sources.length >= 2, "and a new one opened");
  assert.equal(h.last().live, false);
});

test("PLA-273: down long enough, the screen says so and reads again on a slow clock; back live, the notice goes", () => {
  const h = harness();
  h.stream.start();
  h.advance(LIVE_TIMING.noticeMs - LIVE_TIMING.tickMs);
  assert.equal(h.last().stale, false, "not before the notice time");
  h.advance(LIVE_TIMING.tickMs);
  assert.deepEqual(h.last(), { live: false, stale: true }, "a stream that never opened is down too");
  assert.equal(h.log.catchUp, 0);
  h.advance(LIVE_TIMING.catchUpMs);
  assert.equal(h.log.catchUp, 1, "the open views read again once per catch-up window");
  h.advance(LIVE_TIMING.catchUpMs);
  assert.equal(h.log.catchUp, 2);
  h.current().fire("ready");
  assert.deepEqual(h.last(), { live: true, stale: false });
  h.advance(LIVE_TIMING.catchUpMs);
  assert.equal(h.log.catchUp, 2, "no catch-up while live");
});

test("PLA-273: coming back into view opens a closed stream at once; stop closes it for good", () => {
  const h = harness();
  h.stream.start();
  h.current().fire("ready");
  h.current().fail(CLOSED);
  h.stream.poke();
  assert.equal(h.sources.length, 2, "at once, without waiting for the next look");
  h.stream.poke();
  assert.equal(h.sources.length, 2, "an open or opening stream is not replaced");
  h.stream.stop();
  assert.equal(h.current().closed, true);
  h.advance(LIVE_TIMING.silenceMs * 3);
  assert.equal(h.sources.length, 2, "nothing opens after stop");
});

test("PLA-273: an old stream's late events do not count for the new one", () => {
  const h = harness();
  h.stream.start();
  const old = h.current();
  old.fire("ready");
  old.fail(CLOSED);
  h.stream.poke();
  old.fire("ready");
  old.fire("change", "{}");
  assert.equal(h.last().live, false, "only the current stream says live");
  assert.deepEqual(h.log.changes, []);
});

test("PLA-273: a project-wide change (a release) refreshes Camino and the project read; a footprint never names one", () => {
  const s = (e: Parameters<typeof liveKeys>[0]) => liveKeys(e).map((k) => JSON.stringify(k));
  const release = s({ type: "project", project: "tienda" });
  for (const k of ['["company"]', '["camino","tienda"]', '["company-project","tienda"]', '["company-ficha","tienda"]']) assert.ok(release.includes(k), k);
  assert.equal(s({ type: "footprint", project: "" }).some((k) => k.startsWith('["camino"')), false);
});

test("PLA-273: the provider opens the stream before the pages' reads and the shell shows the notice with a reload", () => {
  const live = readFileSync(new URL("../ui/src/lib/live.tsx", import.meta.url), "utf8");
  assert.match(live, /useLayoutEffect\(\(\) => \{/, "a layout effect runs before the reads' passive effects");
  assert.doesNotMatch(live, /\buseEffect\(/);
  assert.match(live, /createLiveStream\(/);
  const shell = readFileSync(new URL("../ui/src/components/app-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /<StaleBanner \/>/);
  assert.match(shell, /window\.location\.reload\(\)/);
  const words = readFileSync(new URL("../ui/src/lib/shell-words.ts", import.meta.url), "utf8");
  assert.match(words, /staleBanner: "Sin conexión en vivo con Plania/);
  assert.match(words, /reload: "Recargar"/);
});
