// PLA-I108-8: what a delivery's card and its merge wait for from the verification lane, and the lane's words. Kept apart
// from the lane itself (src/runner/verification-lane.ts) so the screen's reads and finish import it without the lane's
// machinery.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { stepRangeOf } from "./one-branch.js";
import { askedCommands, verificationOf } from "./verification.js";
import { VERIFY_WORK } from "./verify.js";
import { repoPathOf, type GitFn } from "./worktree.js";

export const VERIFICATION_WORDS = defineWords({
  es: {
    returned: (commit: string, name: string, command: string, output: string) =>
      `Las comprobaciones de la entrega (${commit}) fallaron en «${name}» (\`${command}\`). Corrígelo en tu carpeta, haz commit y vuelve a entregar.\n\n${output}`,
    running: "Las comprobaciones de esta entrega todavía están corriendo.",
    failed: (name: string) => `Las comprobaciones de esta entrega fallaron en «${name}»: vuelve al constructor.`,
    machine: (why: string) => `Las comprobaciones no pudieron correr en esta máquina después de varios intentos: ${why}`,
    noRepo: "no encontré el repositorio del proyecto en esta máquina",
    noCheckout: (commit: string) => `no pude preparar una copia limpia del commit ${commit}`,
    noInstall: (command: string, line: string) => `no se pudieron instalar las dependencias (${command})${line ? `: ${line}` : ""}`,
    noFolder: "la carpeta de la copia desapareció mientras corrían las comprobaciones",
    crashed: (why: string) => `las comprobaciones se interrumpieron: ${why}`,
  },
  en: {
    returned: (commit: string, name: string, command: string, output: string) =>
      `The delivery's checks (${commit}) failed on “${name}” (\`${command}\`). Fix it in your folder, commit and deliver again.\n\n${output}`,
    running: "This delivery's checks are still running.",
    failed: (name: string) => `This delivery's checks failed on “${name}”: it goes back to the builder.`,
    machine: (why: string) => `The checks could not run on this machine after several tries: ${why}`,
    noRepo: "the project's repository is not on this machine",
    noCheckout: (commit: string) => `could not prepare a clean copy of commit ${commit}`,
    noInstall: (command: string, line: string) => `the dependencies could not be installed (${command})${line ? `: ${line}` : ""}`,
    noFolder: "the copy's folder vanished while the checks ran",
    crashed: (why: string) => `the checks were interrupted: ${why}`,
  },
});

/** Whether finish hands the list to the lane (the default) or runs it itself, in the builder's turn, as before
 *  (settings.qa.verify_on_finish true). false still means: finish runs nothing and asks nothing (the QA lane does). */
export const verifiesOffTurn = (p: Pick<Project, "settings">): boolean => p.settings?.qa?.verify_on_finish !== true;

export type VerificationGate = { pending: boolean; hold: string | null };

/** Whether a delivery waits for its verification: pending while it is queued or running, or failed (the step is on its
 *  way back to the builder), so the owner is not offered a commit whose checks did not pass; a hold when the machine
 *  could not run them. A delivery nobody asked a verification for (verify_on_finish true or false, no list) waits for
 *  nothing here. */
export async function verificationGate(db: Db, p: Pick<Project, "id"> | null, t: Pick<Task, "id" | "parentId" | "status"> | null, head: string | null): Promise<VerificationGate> {
  if (!p || !t) return { pending: false, hold: null };
  // A step of an initiative on one branch is read at its own last commit, not at the pull request's newest.
  const range = t.parentId ? await stepRangeOf(db, t.id) : null;
  const commit = range?.to ?? head;
  if (!commit) return { pending: false, hold: null };
  const r = await verificationOf(db, p.id, commit);
  if (r.state === "queued" || r.state === "running") return { pending: true, hold: null };
  // Failed: the step went back to the builder (no card until it delivers again); one that could not go back says why.
  if (r.state === "fail") return t.status === ST.inReview ? { pending: false, hold: say(VERIFICATION_WORDS).failed(r.failed?.name ?? "?") } : { pending: true, hold: null };
  if (r.state === "error") return { pending: false, hold: say(VERIFICATION_WORDS).machine(r.hold ?? "") };
  return { pending: false, hold: null };
}

/** Why this delivery may not be merged now, in the owner's words, or null: its commit's checks are still running, or
 *  failed. The merge itself asks (src/api/thread-actions.ts), so nothing lands on a commit that did not pass. */
export async function landingRefusal(db: Db, t: Pick<Task, "id" | "projectId" | "parentId" | "prUrl">): Promise<string | null> {
  const range = t.parentId ? await stepRangeOf(db, t.id) : null;
  let commit = range?.to ?? null;
  if (!commit) {
    const pr = await readerOf(db).get("pullRequests", t.prUrl ? { url: t.prUrl } : { taskId: t.id });
    commit = pr?.headSha ?? null;
  }
  if (!commit) return null;
  const r = await verificationOf(db, t.projectId, commit);
  if (r.state === "queued" || r.state === "running") return say(VERIFICATION_WORDS).running;
  if (r.state === "fail") return say(VERIFICATION_WORDS).failed(r.failed?.name ?? "?");
  return null;
}

/** PLA-I108 (join): what the lane says about one delivered commit, for whoever approves a step without the owner (the
 *  automatic accept, the product owner under «Al final»):
 *    pass      the commit passed its checks
 *    running   queued or running: wait, never approve
 *    failed    a check failed, or the machine could not run them
 *    missing   this delivery has a list the lane runs and the commit has no result: never approve
 *    unasked   nobody asks the lane for this delivery (no list, or the project keeps its checks inside finish or in the
 *              QA lane): the caller reads what it read before (a pass on record on the last commit) */
export type CommitChecks = "pass" | "running" | "failed" | "missing" | "unasked";

/** Whether finish hands this delivery's list to the lane: the same conditions as finish's own plan (verifyPlan), minus
 *  the builder's folder, read from the project's repository. */
export async function laneListExpected(db: Db, p: Pick<Project, "slug" | "settings">, t: Pick<Task, "id" | "parentId" | "kind" | "workType">, deps: { git?: GitFn; env?: NodeJS.ProcessEnv } = {}): Promise<boolean> {
  if (p.settings?.qa?.verify_on_finish !== undefined) return false;
  if (t.kind !== "ticket" || !VERIFY_WORK.has(t.workType ?? "code")) return false;
  if (!(p.settings?.qa?.verify ?? []).length) return false;
  const { deliveryListOf } = await import("./delivery-list.js");
  const list = await deliveryListOf(db, p, t, repoPathOf(p.slug, p.settings, deps.env), { git: deps.git });
  return askedCommands(list.items).length > 0;
}

export async function commitChecks(db: Db, p: Pick<Project, "id" | "slug" | "settings">, t: Pick<Task, "id" | "parentId" | "kind" | "workType">, commit: string | null, deps: { git?: GitFn; env?: NodeJS.ProcessEnv } = {}): Promise<CommitChecks> {
  const r = commit ? await verificationOf(db, p.id, commit) : null;
  if (r?.state === "pass") return "pass";
  if (r?.state === "queued" || r?.state === "running") return "running";
  if (r?.state === "fail" || r?.state === "error") return "failed";
  return (await laneListExpected(db, p, t, deps)) ? "missing" : "unasked";
}
