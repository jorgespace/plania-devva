// PLA-I92-6 (guided test 7): a read the screen polls answers within a bound under load. On an 8 GB Mac deep in swap the
// idea page sat on «Leyendo la ficha» for about 25 minutes: every read of the ficha took longer than the screen waited,
// and each poll started one more. Here a read keeps the last good answer per key; when a new read has not finished within
// boundMs, the last answer goes out instead (with the time it was read), and the read goes on in the background to
// refresh it. Reads of one key share one in-flight promise, so a stalled server is not asked the same thing again and
// again. With nothing kept yet the caller waits for the read itself (there is nothing else to show; the screen then says
// the machine is slow). The clock and the timer are injectable for tests.
export type BoundedAnswer<T> = { value: T; cachedAt: number | null };

export function boundedReader<T>(opts: { boundMs: number; max?: number; keep?: (v: T) => boolean; now?: () => number; wait?: (ms: number) => Promise<void> }) {
  const max = opts.max ?? 200;
  const keep = opts.keep ?? (() => true);
  const now = opts.now ?? Date.now;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  const kept = new Map<string, { at: number; value: T }>();
  const flying = new Map<string, Promise<T>>();
  const TIMEOUT = Symbol("timeout");

  return async function read(key: string, fn: () => Promise<T>): Promise<BoundedAnswer<T>> {
    let p = flying.get(key);
    if (!p) {
      p = fn().then((v) => {
        if (keep(v)) {
          kept.delete(key);
          kept.set(key, { at: now(), value: v });
          while (kept.size > max) kept.delete(kept.keys().next().value!);
        }
        return v;
      });
      const mine = p;
      flying.set(key, mine);
      void mine.then(
        () => flying.get(key) === mine && flying.delete(key),
        () => flying.get(key) === mine && flying.delete(key),
      );
    }
    const hit = kept.get(key);
    if (!hit) return { value: await p, cachedAt: null };
    const first = await Promise.race([p, wait(opts.boundMs).then(() => TIMEOUT)]).catch((e: unknown) => {
      // A read that failed while a good answer is kept: the kept one is better than an error page.
      console.log(`[bounded-read] ${key}: ${e instanceof Error ? e.message : String(e)}`);
      return TIMEOUT;
    });
    if (first !== TIMEOUT) return { value: first as T, cachedAt: null };
    return { value: hit.value, cachedAt: hit.at };
  };
}
