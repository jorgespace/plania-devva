// Registers the service worker that lets Plania open from the home screen without a network.
// Only in a production build, and only where the browser allows it (localhost or HTTPS).
//
// PLA-I46-1: a page left open (the home-screen app, a pinned tab) never asked for a new build, so it
// kept the old bundle in memory after a deploy. It now checks /sw.js when it comes back to the front
// and every 15 minutes; the new worker takes over (skipWaiting + clients.claim in ui/sw.js) and the
// page reloads once onto the new build: at once when it is in the background, else at its next
// visibility change (leaving, or coming back before anything is typed), so a half-written Pedir is
// never wiped under the owner's fingers.
//
// PLA-I92-10 (F-5): every page logged «An unknown error occurred when fetching the script»: register() failed (the
// script could not be fetched as a worker there: an insecure origin, a browser or pane that does not run workers, a
// build with no sw.js) and the warning went to the console on each load. Now it registers only where it can work
// (a production build, a secure context, worker support) and after /sw.js answered as JavaScript; otherwise, or when
// register() still fails, it stays off without a console line (the reason is on <html data-sw>).
const CHECK_EVERY_MS = 15 * 60_000;

/** PLA-I92-10: whether this page may register the worker at all. */
export function swAllowed(env: { prod: boolean; supported: boolean; secure: boolean }): boolean {
  return env.prod && env.supported && env.secure;
}

/** PLA-I92-10: /sw.js answered as a worker script: 200, no redirect (a worker may not be behind one), JavaScript. An
 * index.html fallback (text/html) or an error page is not. */
export function swScriptOk(r: { ok: boolean; redirected: boolean; contentType: string | null }): boolean {
  return r.ok && !r.redirected && /javascript|ecmascript/i.test(r.contentType ?? "");
}

const markSw = (state: string) => {
  document.documentElement.dataset.sw = state;
};

export function registerServiceWorker() {
  if (!swAllowed({ prod: import.meta.env.PROD, supported: "serviceWorker" in navigator, secure: window.isSecureContext })) return;
  window.addEventListener("load", async () => {
    const script = await fetch("/sw.js", { cache: "no-store" })
      .then((r) => ({ ok: r.ok, redirected: r.redirected, contentType: r.headers.get("content-type") }))
      .catch(() => null);
    if (!script || !swScriptOk(script)) {
      markSw("off:script");
      return;
    }
    // Only a worker replacing an earlier one means a new build; the first install must not reload.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let pending = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || pending) return;
      pending = true;
      if (document.visibilityState === "hidden") window.location.reload();
    });
    document.addEventListener("visibilitychange", () => pending && window.location.reload());
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        const check = () => void registration.update().catch(() => undefined);
        document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
        window.setInterval(check, CHECK_EVERY_MS);
        markSw("on");
      })
      .catch(() => markSw("off:register"));
  });
}
