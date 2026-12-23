// PLA-273 (live guided test, 2026-12-05): the project page in Compañía said «Reconectando» for about an hour while
// /te-toca, /pedir and /ceo said «En vivo», and its Panel kept «Nada por publicar» after a release became ready, until
// a reload. The screen talks to the server over plain HTTP/1.1, where a browser opens at most six connections to one
// host, shared by every tab; the live stream holds one of them for as long as it is open. The stream was opened in
// the provider's passive effect, which React runs after every child's effect: on the project page a dozen reads
// (company, ficha, pulso, usual, camino, copias, pruebas, readiness…) were already queued for those six connections,
// so the stream waited behind them, and the only way out of a stream that closed was the page coming back into view.
// Nothing ever said the screen was no longer current, and nothing read again while it was down.
//
// This is the stream's own life, without React or a browser: it is opened, it says when it is live, it opens again
// when the browser gives up on it (CLOSED) or when a stream that was live goes silent past two server pings, and it
// tells the screen once the stream has been down long enough to say so (with a reload) and to read again on a slow
// clock. lib/live.tsx wires it to EventSource and the query client. No "@/" imports: tests read lib files with node.

/** EventSource's readyState values. */
export const CONNECTING = 0;
export const OPEN = 1;
export const CLOSED = 2;

/** What this needs of an EventSource (a fake in tests). */
export type SourceLike = {
  readonly readyState: number;
  addEventListener(type: string, listener: (msg: { data?: unknown }) => void): void;
  onerror: ((ev: never) => unknown) | null;
  close(): void;
};

export type Timer = { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void };

export const LIVE_TIMING = {
  /** How often the stream's state is looked at. */
  tickMs: 5_000,
  /** A live stream that hears nothing (the server pings every 25 s) for this long is dead: a Mac that slept, a socket
   *  the server lost. It is closed and opened again. */
  silenceMs: 60_000,
  /** Down this long and the screen says it may not be current, with a reload. */
  noticeMs: 20_000,
  /** While the screen says so, the open views read again this often (the stream would have told them). */
  catchUpMs: 60_000,
  /** Waits before opening again a stream the browser gave up on, by attempt; the last repeats. */
  backoffMs: [1_000, 2_000, 5_000, 10_000, 30_000],
} as const;

export type Timing = { tickMs: number; silenceMs: number; noticeMs: number; catchUpMs: number; backoffMs: readonly number[] };

export const backoffOf = (attempt: number, t: Pick<Timing, "backoffMs"> = LIVE_TIMING): number =>
  t.backoffMs[Math.min(Math.max(0, attempt), t.backoffMs.length - 1)]!;

/** live: the server said ready and has not gone quiet. stale: not live for at least noticeMs. */
export type LiveStatus = { live: boolean; stale: boolean };

export type StreamDeps = {
  open: () => SourceLike;
  now: () => number;
  timer: Timer;
  onStatus: (s: LiveStatus) => void;
  /** The server said ready: catch up on anything missed while not live. */
  onReady: () => void;
  /** One change, as the server sent it (the JSON text). */
  onChange: (data: string) => void;
  /** Down long enough: read the open views again (once per catchUpMs). */
  onCatchUp: () => void;
  timing?: Partial<Timing>;
};

export function createLiveStream(deps: StreamDeps) {
  const t: Timing = { ...LIVE_TIMING, ...deps.timing };
  let source: SourceLike | null = null;
  let live = false;
  let stale = false;
  let lastHeard = 0;
  // Since when the stream is not live (the page's start counts: a stream that never opens is down too).
  let downSince = deps.now();
  let attempts = 0;
  let retryAt: number | null = null;
  let lastCatchUp = 0;
  let stopped = false;
  let tickHandle: unknown = null;

  const emit = () => deps.onStatus({ live, stale });
  const setLive = (on: boolean) => {
    const now = deps.now();
    if (on) {
      const changed = !live || stale;
      live = true;
      stale = false;
      lastHeard = now;
      attempts = 0;
      retryAt = null;
      if (changed) emit();
      return;
    }
    if (!live) return;
    live = false;
    downSince = now;
    emit();
  };

  function open() {
    if (stopped) return;
    source?.close();
    retryAt = null;
    const s = deps.open();
    source = s;
    s.addEventListener("ready", () => {
      if (s !== source) return;
      setLive(true);
      deps.onReady();
    });
    s.addEventListener("ping", () => {
      if (s === source) lastHeard = deps.now();
    });
    s.addEventListener("change", (msg) => {
      if (s !== source) return;
      lastHeard = deps.now();
      if (typeof msg.data === "string") deps.onChange(msg.data);
    });
    s.onerror = () => {
      if (s !== source) return;
      setLive(false);
      // CONNECTING: the browser retries on its own. CLOSED: it gave up (a 401, a refused connection), so this does.
      if (s.readyState === CLOSED && retryAt === null) retryAt = deps.now() + backoffOf(attempts++, t);
    };
  }

  /** Looks at the stream: opens it again when it is closed or silent, and says when it has been down too long. */
  function tick() {
    if (stopped || !source) return;
    const now = deps.now();
    if (live && now - lastHeard > t.silenceMs) {
      setLive(false);
      retryAt = now + backoffOf(attempts++, t);
      source.close();
    } else if (source.readyState === CLOSED && retryAt === null) {
      retryAt = now + backoffOf(attempts++, t);
    }
    if (retryAt !== null && now >= retryAt) open();
    if (!live && !stale && now - downSince >= t.noticeMs) {
      stale = true;
      lastCatchUp = now;
      emit();
    } else if (stale && now - lastCatchUp >= t.catchUpMs) {
      lastCatchUp = now;
      deps.onCatchUp();
    }
  }

  function schedule() {
    tickHandle = deps.timer.set(() => {
      tick();
      if (!stopped) schedule();
    }, t.tickMs);
  }

  return {
    start() {
      open();
      schedule();
      emit();
    },
    /** The page came back into view, or the network returned: a closed or silent stream opens again at once. */
    poke() {
      if (stopped || !source) return;
      const silent = live && deps.now() - lastHeard > t.silenceMs;
      if (source.readyState === CLOSED || silent) {
        setLive(false);
        open();
      }
    },
    stop() {
      stopped = true;
      if (tickHandle !== null) deps.timer.clear(tickHandle);
      source?.close();
      source = null;
    },
    /** For tests. */
    tick,
  };
}
