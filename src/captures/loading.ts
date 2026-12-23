// PLA-383: whether a page is still loading when its photo is due. Chrome's load event says the document arrived, not
// that the app drew it: an app's list screen was kept as a photo of its loading screen. These read what the page itself
// says, in what is on screen: aria-busy, a status that says it is loading, and a React Suspense boundary still waiting.
// PLA-384: a view transition too. While it runs Chrome paints the old screen as it was, so a loading screen the page had
// already removed was still in the photo. Other animations are not read: a page may move forever.
// A progress bar is never read as loading: a loan's «3 de 6 cuotas» is content.

/** How long a page that says it is loading is waited for. */
export const LOAD_WAIT_MS = 10_000;
const POLL_MS = 200;
/** Quiet reads in a row that end the wait: about 800 ms, so what just arrived has finished appearing. */
const QUIET_READS = 4;

/** The browser-side reader: true while the page says it is loading. */
export const LOADING_SCRIPT = `(() => { /* __planiaLoading */
  const seen = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    return !e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  if (document.activeViewTransition) return true;
  if (document.getAnimations().some((a) => a.playState === 'running' && String((a.effect && a.effect.pseudoElement) || '').startsWith('::view-transition'))) return true;
  if ([...document.querySelectorAll('[aria-busy="true"]')].some(seen)) return true;
  const says = (e) => /^\\s*(cargando|preparando|loading)(?![a-záéíóúñ])/i.test(e.getAttribute('aria-label') || e.innerText || '');
  if ([...document.querySelectorAll('[role="status"]')].some((e) => says(e) && seen(e))) return true;
  const w = document.createTreeWalker(document.body || document, NodeFilter.SHOW_COMMENT);
  while (w.nextNode()) if (w.currentNode.data === '$?' || w.currentNode.data === '$~') return true;
  return false;
})()`;

/**
 * Waits while the page says it is loading; false when it still does at the limit. One loading state often gives way to
 * another (a splash, then a skeleton) and the content fades in after it (an app's cards came out blurred), so once one was
 * seen the page has to stay quiet for QUIET_READS.
 */
export async function untilLoaded(loading: () => Promise<boolean>, waitMs: number = LOAD_WAIT_MS, pollMs: number = POLL_MS): Promise<boolean> {
  const until = Date.now() + waitMs;
  // Only a plain true is loading: a read that fails (mid-navigation) is not.
  const busy = async () => (await loading().catch(() => false)) === true;
  if (!(await busy())) return true;
  let quiet = 0;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, pollMs));
    quiet = (await busy()) ? 0 : quiet + 1;
    if (quiet >= QUIET_READS) return true;
  }
  return quiet > 0;
}
