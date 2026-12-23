import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createLiveStream, type LiveStatus } from "./live-stream";
import { createRefresher, liveKeys } from "./refresco";
import type { LiveEvent } from "./types";

// One EventSource per tab. Each change invalidates the affected queries, and rows changed
// by someone else (an agent over MCP) are flagged for a short highlight.
// A phone suspends a home-screen app and can leave the stream closed for good, so it is
// reopened whenever the page comes back into view or the network returns.
// PLA-273: and on its own (lib/live-stream.ts) when it closes or goes silent; `stale` says it has been down long
// enough that the screen shows a notice with a reload.

const HIGHLIGHT_MS = 2500;
const LOCAL_ECHO_MS = 3000;

type LiveState = {
  connected: boolean;
  /** PLA-273: not live for a while: what the screen shows may be old. */
  stale: boolean;
  online: boolean;
  isFresh: (slug: string, key: string) => boolean;
  markLocal: (slug: string, key: string) => void;
};

const LiveContext = createContext<LiveState>({ connected: false, stale: false, online: true, isFresh: () => false, markLocal: () => {} });

function subscribeOnline(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

// Whether the device has a network at all (not whether Plania answers).
export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>({ live: false, stale: false });
  const online = useOnline();
  const [fresh, setFresh] = useState<Map<string, number>>(new Map());
  const local = useRef(new Map<string, number>());

  // PLA-273: a layout effect, so the stream is asked for before any page's reads (React runs layout effects before
  // every passive effect, and TanStack Query starts its reads in passive effects). Over HTTP/1.1 the browser has six
  // connections to Plania for all its tabs together; asked for last, the stream waited behind a project page's reads.
  useLayoutEffect(() => {
    // NEWPROJ-5: La corriente reads the company query, which only polled (every 20 s), so a step that could not
    // start kept saying it was about to. A change now refreshes it, once per burst of changes.
    // PLA-I82-21 (guided test 4): every query a change touches is gathered and refreshed once per second, and a
    // refresh never cancels a read already on its way (a slow «Todo» under a burst of changes never finished).
    const refresh = createRefresher((queryKey) => void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false }));
    // PLA-273: the stream's life (lib/live-stream.ts): it opens again when it closes or goes silent, and says when
    // the screen has been without it long enough that what it shows may be old.
    const stream = createLiveStream({
      open: () => new EventSource("/api/events"),
      now: () => Date.now(),
      timer: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
      onStatus: (s) => setStatus((prev) => (prev.live === s.live && prev.stale === s.stale ? prev : s)),
      // Catch up on anything missed while disconnected.
      onReady: () => void queryClient.invalidateQueries(undefined, { cancelRefetch: false }),
      // While the stream is down the open views read again on a slow clock; nothing else would change them.
      onCatchUp: () => void queryClient.invalidateQueries(undefined, { cancelRefetch: false }),
      onChange: (data) => {
        const event = JSON.parse(data) as LiveEvent;
        refresh.add(liveKeys(event));
        if (!event.key) return;
        const id = `${event.project}/${event.key}`;
        if (Date.now() - (local.current.get(id) ?? 0) < LOCAL_ECHO_MS) return; // our own write
        setFresh((m) => new Map(m).set(id, Date.now()));
        setTimeout(() => setFresh((m) => {
          const next = new Map(m);
          next.delete(id);
          return next;
        }), HIGHLIGHT_MS);
      },
    });
    stream.start();
    const poke = () => {
      if (document.visibilityState === "visible") stream.poke();
    };
    document.addEventListener("visibilitychange", poke);
    window.addEventListener("pageshow", poke);
    window.addEventListener("online", poke);
    return () => {
      document.removeEventListener("visibilitychange", poke);
      window.removeEventListener("pageshow", poke);
      window.removeEventListener("online", poke);
      refresh.cancel();
      stream.stop();
    };
  }, [queryClient]);

  const isFresh = useCallback((slug: string, key: string) => fresh.has(`${slug}/${key}`), [fresh]);
  const markLocal = useCallback((slug: string, key: string) => {
    local.current.set(`${slug}/${key}`, Date.now());
  }, []);

  return (
    <LiveContext.Provider value={{ connected: status.live, stale: status.stale, online, isFresh, markLocal }}>{children}</LiveContext.Provider>
  );
}

export const useLive = () => useContext(LiveContext);
