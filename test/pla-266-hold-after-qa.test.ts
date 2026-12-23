// PLA-266 (guided test): a builder's pass that still counted failures in files the change does not touch held Aceptar
// for good, although QA then passed the same commit. Pure: the rows are what the results table holds, newest first.
import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceRow, failuresHold } from "../src/api/company-decisions.js";

type Row = { verdict: string; kind: string; commit: string | null; counts: { pass?: number; fail?: number } | null };
const r = (verdict: string, kind: string, commit: string | null, counts: Row["counts"] = null): Row => ({ verdict, kind, commit, counts });
const builder = r("pass", "test", "a99bc28", { pass: 614, fail: 4 });

test("PLA-266: QA's newer pass on the same commit lifts the hold of the builder's unrelated failures; the counts stay shown", () => {
  const rows = [r("pass", "verify", "a99bc28"), r("warn", "visual", "a99bc28"), r("pass", "test", "a99bc28"), builder];
  const shown = evidenceRow(rows);
  assert.equal(shown, builder, "the card still shows 614 pass · 4 fail");
  assert.equal(failuresHold(rows, shown), false);
});

test("PLA-266: the failures still hold with no QA pass, a QA pass on another commit, or one older than the run", () => {
  assert.equal(failuresHold([builder], builder), true);
  const other = [r("pass", "verify", "0000000"), builder];
  assert.equal(failuresHold(other, evidenceRow(other)), true, "another commit");
  const older = [builder, r("pass", "verify", "a99bc28")];
  assert.equal(failuresHold(older, evidenceRow(older)), true, "QA passed before the failing run");
  const qaFailed = [r("fail", "verify", "a99bc28"), builder];
  assert.equal(failuresHold(qaFailed, evidenceRow(qaFailed)), true, "a failed QA is the result shown, and it holds");
});

test("PLA-266: a failed verdict always holds, and a clean pass never does", () => {
  const failed = r("fail", "test", "a99bc28", { pass: 600, fail: 2 });
  assert.equal(failuresHold([r("pass", "verify", "a99bc28"), failed], failed), true);
  assert.equal(failuresHold([r("pass", "test", "a99bc28", { pass: 10, fail: 0 })], r("pass", "test", "a99bc28", { pass: 10, fail: 0 })), false);
  assert.equal(failuresHold([], null), false);
});
