// PLA-274 (guided test, 2026-12-05): «Pruébala en vivo» opened a popup, the in-app browser blocked it, and the control
// sat on «Entrando…» for minutes while the copy already answered on its port; there was no plain link and the owner
// had to guess the port. What the delivery's live-copy control shows is decided here, pure, so tests drive it with
// fake reads: a plain link once the copy answers (with or without popups), «Entrando…» only while it is asked and for
// at most ENTER_WAIT_MS, then the copy's own address as a link when the signed-in one never came.
import type { EntregaRead, VivoRead } from "./api";

/** How long «Entrando…» may last before the card stops waiting and offers the copy's own address. */
export const ENTER_WAIT_MS = 20_000;
/** How often the card asks whether the signed-in copy answers while it waits. */
export const ENTER_POLL_MS = 2_000;

export type CopiaControl =
  /** The copy answers: a normal link (target _blank), so it opens with or without popups. `signed` false: the copy's
   *  own address, without Plania's sign-in in front, because the signed-in one did not come in time. */
  | { kind: "link"; href: string; signed: boolean }
  /** Asked, not answered yet, for less than ENTER_WAIT_MS. */
  | { kind: "entering" }
  /** The copy is on and nobody asked for it yet. */
  | { kind: "open" }
  /** The copy is not on (or still starting, or failed): the control that turns it on says so. */
  | { kind: "off" };

const join = (base: string, path: string | null | undefined) => base.replace(/\/+$/, "") + (path ? (path.startsWith("/") ? path : `/${path}`) : "");

export function copiaControl(s: { live: Pick<EntregaRead, "phase" | "url"> | null; vivo: Pick<VivoRead, "url"> | null; path: string | null; askedAt: number | null; now: number }): CopiaControl {
  // Review fix: a copy that is no longer on links nowhere, even if its signed-in address is still remembered.
  if (s.live?.phase !== "live") return { kind: "off" };
  if (s.vivo?.url) return { kind: "link", href: join(s.vivo.url, s.path), signed: true };
  if (s.askedAt === null) return { kind: "open" };
  // A read without an address (it failed) ends the wait at once; otherwise it lasts ENTER_WAIT_MS.
  if (!s.vivo && s.now - s.askedAt < ENTER_WAIT_MS) return { kind: "entering" };
  // Asked and it did not answer in time, or answered with an error: the copy's own address, so the owner never has
  // to guess the port.
  if (s.live.url) return { kind: "link", href: join(s.live.url, s.path), signed: false };
  return { kind: "open" };
}

/** A tab opened inside the click, or null when the browser refuses popups (it may also throw instead). */
export function openBlank(open: ((url: string, target: string) => unknown) | undefined): { location: { href: string }; opener: unknown; close(): void } | null {
  if (!open) return null;
  try {
    const tab = open("about:blank", "_blank") as { location: { href: string }; opener: unknown; close(): void } | null | undefined;
    return tab ?? null;
  } catch {
    return null;
  }
}

/** Sends an already-open tab to the copy; false when the tab is gone or the browser will not let it move. */
export function sendTab(tab: { location: { href: string }; opener: unknown; close(): void } | null, url: string | null): boolean {
  if (!tab) return false;
  try {
    if (!url) {
      tab.close();
      return false;
    }
    tab.opener = null;
    tab.location.href = url;
    return true;
  } catch {
    return false;
  }
}
