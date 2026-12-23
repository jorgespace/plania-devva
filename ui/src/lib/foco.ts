// PLA-I106-6: focus stays inside an open menu or popover. Pure DOM, no dependency, tested without a browser
// (test/i106-6-foco.test.ts) through nextFocus.
// No "@/" imports: tests read lib files with node directly.

export const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

/** Where Tab lands inside a closed set of n stops: from stop `at` (-1: focus is outside or on the box itself), forward
 *  or back, wrapping at the ends. -1 when there is nowhere to go. */
export function nextFocus(n: number, at: number, back: boolean): number {
  if (n <= 0) return -1;
  if (at < 0) return back ? n - 1 : 0;
  return (at + (back ? -1 : 1) + n) % n;
}

type TabKey = { key: string; shiftKey: boolean; preventDefault: () => void };

/** Call from a keydown inside `box`: Tab and Shift+Tab cycle through what can take focus in it and never leave.
 *  Returns whether the key was taken. */
export function keepFocusIn(box: HTMLElement | null, e: TabKey): boolean {
  if (!box || e.key !== "Tab") return false;
  const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
  const j = nextFocus(all.length, all.indexOf(document.activeElement as HTMLElement), e.shiftKey);
  e.preventDefault();
  if (j >= 0) all[j]!.focus();
  return true;
}
