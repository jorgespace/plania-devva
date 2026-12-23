// The test counts of a QA lane's verify steps, alone so readers outside the runner (the release sheet,
// src/captures/release-steps.ts) take it without the runner's imports.
import type { QaVerifyItem } from "../db/schema.js";

export function testsOf(verify: QaVerifyItem[]): { pass: number; total: number } {
  let pass = 0;
  let total = 0;
  for (const v of verify) {
    if (v.pass === null && v.fail === null) continue;
    // PLA-308: a flaky step counts as passed (it is ok), so its failures do not hold Aceptar as the change's.
    pass += (v.pass ?? 0) + (v.flaky ? (v.fail ?? 0) : 0);
    total += (v.pass ?? 0) + (v.fail ?? 0);
  }
  return { pass, total };
}
