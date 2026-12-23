// PLA-347: what the Publicar sheet says, and when it asks GitHub again, while it holds no release to show.
// Seen live: the owner pressed «Aprobar y publicar»; the initiative merged in 6 s; the sheet asked once when it opened
// (before the merge) and once when the approval ended (answered from that same old read), then settled on «Ya no hay
// nada por publicar» with five changes merged. A reload 20 s later showed them.
// Now the sheet does not ask while the approval is going in, and after it keeps asking until the plan arrives, or two
// reads made after the approval both say nothing is behind, or a time limit passes and it says why in plain words.
// It never says «nada por publicar» on a read older than the approval. Pure; no "@/" imports: a test reads this file.

export const ESPERA = {
  /** Between two asks while the sheet waits for the merged steps. */
  everyMs: 4_000,
  /** How long it waits before it says GitHub is late. */
  limitMs: 90_000,
  /** Reads made after the approval that must agree before «nada por publicar» is believed. */
  agree: 2,
};

export type EsperaIn = {
  /** The sheet holds a release to show. */
  hasPlan: boolean;
  /** The owner's approval is still going in (the click that opened the sheet). */
  approving: boolean;
  /** When that approval went in, if it did while this sheet was open (ms). */
  approvedAt: number | null;
  /** The server's last answer: steps are merged that the plan does not offer yet. */
  behind: boolean;
  /** When the sheet opened, or when the owner asked it to look again (ms). */
  since: number;
  /** When the last ask started (ms), null before the first. */
  lastAskAt: number | null;
  /** Asks answered after the approval by a read of GitHub of their own that found nothing behind. */
  cleanReads: number;
  /** An ask is on its way. */
  asking: boolean;
  now: number;
};

export type EsperaOut = {
  /** plan: show the release. approving / checking: wait, saying so. late: the limit passed, say why. empty: nothing. */
  state: "plan" | "approving" | "checking" | "late" | "empty";
  /** Ask again in this many ms (0: now); null: do not ask. */
  askInMs: number | null;
  /** The ask wants a read of its own, not the answer of one made before the approval. */
  afterApproval: boolean;
};

export function publishWait(i: EsperaIn): EsperaOut {
  if (i.hasPlan) return { state: "plan", askInMs: null, afterApproval: false };
  if (i.approving) return { state: "approving", askInMs: null, afterApproval: false };
  const approved = i.approvedAt !== null;
  // Two reads after the approval found nothing waiting: it is true that there is nothing to publish.
  const settled = approved && !i.behind && i.cleanReads >= ESPERA.agree;
  const expecting = (approved || i.behind) && !settled;
  if (!expecting) {
    if (i.lastAskAt === null) return { state: "checking", askInMs: i.asking ? null : 0, afterApproval: false };
    return { state: i.asking ? "checking" : "empty", askInMs: null, afterApproval: false };
  }
  const from = Math.max(i.since, i.approvedAt ?? i.since);
  if (i.now - from >= ESPERA.limitMs) return { state: i.asking ? "checking" : "late", askInMs: null, afterApproval: approved };
  if (i.asking) return { state: "checking", askInMs: null, afterApproval: approved };
  // An ask made before the approval says nothing about it: ask at once.
  const stale = i.lastAskAt === null || (approved && i.lastAskAt < i.approvedAt!);
  return { state: "checking", askInMs: stale ? 0 : Math.max(0, i.lastAskAt! + ESPERA.everyMs - i.now), afterApproval: approved };
}
