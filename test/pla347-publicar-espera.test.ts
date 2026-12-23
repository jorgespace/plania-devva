// PLA-347: after the owner's approval the Publicar sheet waits for the merged steps instead of saying there is nothing
// to publish. Pure: the sheet's waiting rule (ui/src/lib/publicar-espera.ts) and the plan's «behind» (release-plan.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ESPERA, publishWait, type EsperaIn } from "../ui/src/lib/publicar-espera.js";
import { releaseBehind, type ReleasePlan } from "../src/mcp/release-plan.js";

const T0 = 1_000_000;
const base: EsperaIn = { hasPlan: false, approving: false, approvedAt: null, behind: false, since: T0, lastAskAt: null, cleanReads: 0, asking: false, now: T0 };
const at = (over: Partial<EsperaIn>) => publishWait({ ...base, ...over });

test("a plan shows at once and nothing is asked", () => {
  assert.deepEqual(at({ hasPlan: true, approvedAt: T0, behind: true }), { state: "plan", askInMs: null, afterApproval: false });
});

test("while the approval goes in the sheet says so and does not ask (that ask used up the server's window)", () => {
  assert.deepEqual(at({ approving: true }), { state: "approving", askInMs: null, afterApproval: false });
  assert.deepEqual(at({ approving: true, lastAskAt: T0, behind: true }), { state: "approving", askInMs: null, afterApproval: false });
});

test("opened with no approval: one ask, then «nada por publicar»", () => {
  assert.deepEqual(at({}), { state: "checking", askInMs: 0, afterApproval: false });
  assert.deepEqual(at({ lastAskAt: T0, asking: true, now: T0 + 500 }), { state: "checking", askInMs: null, afterApproval: false });
  assert.deepEqual(at({ lastAskAt: T0, now: T0 + 900 }), { state: "empty", askInMs: null, afterApproval: false });
});

test("the approval landed: it asks at once for a read of its own, even right after an older ask", () => {
  const out = at({ approvedAt: T0 + 6_000, lastAskAt: T0 + 5_000, now: T0 + 6_000 });
  assert.deepEqual(out, { state: "checking", askInMs: 0, afterApproval: true });
});

test("the live case: asks at open and at the approval both came back empty; the sheet keeps asking, never «empty»", () => {
  const approvedAt = T0 + 6_000;
  let lastAskAt = approvedAt;
  for (let now = approvedAt + 1_000; now < approvedAt + ESPERA.limitMs; now += 1_000) {
    const out = at({ approvedAt, lastAskAt, now });
    assert.equal(out.state, "checking", `at +${now - approvedAt} ms`);
    assert.equal(out.afterApproval, true);
    assert.ok(out.askInMs !== null && out.askInMs <= ESPERA.everyMs);
    if (out.askInMs === 0) lastAskAt = now;
  }
  assert.ok(lastAskAt > approvedAt + ESPERA.limitMs - 2 * ESPERA.everyMs, "it asked until the limit");
  // The plan arrives on one of those asks: it shows without a reload.
  assert.equal(at({ approvedAt, lastAskAt, hasPlan: true, now: approvedAt + 20_000 }).state, "plan");
});

test("between asks it waits the gap, counted from the last ask", () => {
  assert.equal(at({ approvedAt: T0, lastAskAt: T0 + 1_000, now: T0 + 2_000 }).askInMs, ESPERA.everyMs - 1_000);
  assert.equal(at({ approvedAt: T0, lastAskAt: T0 + 1_000, now: T0 + 1_000 + ESPERA.everyMs + 5 }).askInMs, 0);
  assert.equal(at({ approvedAt: T0, lastAskAt: T0 + 1_000, asking: true, now: T0 + 30_000 }).askInMs, null);
});

test("the limit passes: a plain reason, no more asks, and still not «nada por publicar»", () => {
  const out = at({ approvedAt: T0, lastAskAt: T0 + 88_000, now: T0 + ESPERA.limitMs });
  assert.deepEqual(out, { state: "late", askInMs: null, afterApproval: true });
  // An ask still on its way at the limit is let finish.
  assert.equal(at({ approvedAt: T0, lastAskAt: T0 + 89_000, asking: true, now: T0 + ESPERA.limitMs }).state, "checking");
  // «Revisar otra vez» starts a new wait from now.
  const again = at({ approvedAt: T0, since: T0 + 120_000, lastAskAt: null, now: T0 + 120_000 });
  assert.deepEqual(again, { state: "checking", askInMs: 0, afterApproval: true });
});

test("«nada por publicar» after an approval only once reads made after it agree that nothing is behind", () => {
  const approvedAt = T0;
  assert.equal(at({ approvedAt, lastAskAt: T0 + 1, cleanReads: ESPERA.agree - 1, now: T0 + 5_000 }).state, "checking");
  assert.equal(at({ approvedAt, lastAskAt: T0 + 1, cleanReads: ESPERA.agree, now: T0 + 5_000 }).state, "empty");
  // The server still says steps are behind: those reads do not settle it.
  assert.equal(at({ approvedAt, lastAskAt: T0 + 1, cleanReads: ESPERA.agree, behind: true, now: T0 + 5_000 }).state, "checking");
});

test("no approval in this sheet, but the server says merged steps are behind: it waits too, then says why", () => {
  assert.deepEqual(at({ behind: true, lastAskAt: T0, now: T0 + 1_000 }), { state: "checking", askInMs: ESPERA.everyMs - 1_000, afterApproval: false });
  assert.equal(at({ behind: true, lastAskAt: T0 + 88_000, now: T0 + ESPERA.limitMs }).state, "late");
});

// ---- the plan's side
const plan = (over: Partial<ReleasePlan>): ReleasePlan =>
  ({ ahead: 0, shipped: true, merged: null, from_stale: false, tickets: [], ...over }) as ReleasePlan;
const step = (status: string) => ({ key: "APP-1", title: "A step", status, pr_url: null });

test("releaseBehind: merged steps the plan does not offer yet", () => {
  assert.equal(releaseBehind(null), false);
  assert.equal(releaseBehind(plan({})), false, "no steps: nothing is behind");
  // `from` still at the head `into` has: the poller has not read the merge.
  assert.equal(releaseBehind(plan({ tickets: [step("Merged")] })), true);
  // The owner published this very head and the poller has not marked the steps yet: nothing is behind.
  assert.equal(releaseBehind(plan({ tickets: [step("Merged")], merged: { sha: "a", pr_url: "u", at: "2026-01-01T00:00:00Z" } })), false);
  // A step merged after that release (PLA-345): the head is old.
  assert.equal(releaseBehind(plan({ tickets: [step("Merged")], from_stale: true })), true);
  // The plan already offers them, or says it has no GitHub data: the sheet shows the release.
  assert.equal(releaseBehind(plan({ tickets: [step("Merged")], shipped: false, ahead: 3 })), false);
  assert.equal(releaseBehind(plan({ tickets: [step("Merged")], shipped: false, ahead: null })), false);
  assert.equal(releaseBehind(plan({ tickets: [step("In review")] })), false);
});
