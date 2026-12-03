// PLA-I82-32 (guided test 4): the area sweep took a ticket's touched files from the branch diff, which counts files that
// came in by merging the test copy, so a rebuilt ticket was held «areas» on another ticket's files. Only the ticket's own
// commits count. The git here is a fake that answers from a small history.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { changedFiles } from "../src/runner/touched.js";

// The ticket branch, newest first: its own commit, a merge of the test copy, the test copy's commit (second parent),
// its first own commit.
type Commit = { files: string[]; merge?: boolean; firstParent: boolean };
const history: Commit[] = [
  { files: ["src/app/agenda/page.tsx"], firstParent: true },
  { files: ["src/app/catalogo/page.tsx", "src/lib/precios.ts"], merge: true, firstParent: true },
  { files: ["src/app/catalogo/page.tsx", "src/lib/precios.ts"], firstParent: false },
  { files: ["src/app/agenda/form.tsx"], firstParent: true },
];
const calls: string[][] = [];
const git = async (args: string[]) => {
  calls.push(args);
  if (args[0] === "log") {
    const firstParent = args.includes("--first-parent");
    const noMerges = args.includes("--no-merges");
    const files = history.filter((c) => (!firstParent || c.firstParent) && (!noMerges || !c.merge)).flatMap((c) => c.files);
    return { code: 0, stderr: "", stdout: `${files.join("\n\n")}\n` };
  }
  // A three-dot diff would see every file the branch holds, merged ones included.
  if (args[0] === "diff" && args[2]?.includes("...")) return { code: 0, stderr: "", stdout: history.flatMap((c) => c.files).join("\n") };
  if (args[0] === "diff") return { code: 0, stderr: "", stdout: "src/app/agenda/estilos.css\n" };
  return { code: 0, stderr: "", stdout: "src/app/agenda/nuevo.tsx\n" };
};

const wt = mkdtempSync(path.join(tmpdir(), "i82-32-"));
writeFileSync(path.join(wt, ".git"), "gitdir: /nowhere\n");
after(() => rmSync(wt, { recursive: true, force: true }));

test("PLA-I82-32: files that arrive by merging another branch are not the ticket's own", async () => {
  const files = await changedFiles(wt, git, "sandbox");
  assert.deepEqual(files, ["src/app/agenda/estilos.css", "src/app/agenda/form.tsx", "src/app/agenda/nuevo.tsx", "src/app/agenda/page.tsx"]);
  assert.ok(!files.includes("src/lib/precios.ts"));
  const log = calls.find((c) => c[0] === "log");
  assert.ok(log, "reads the branch's own commits");
  assert.deepEqual(log!.slice(-1), ["origin/sandbox..HEAD"]);
  assert.ok(!calls.some((c) => c.some((a) => a.includes("..."))), "no merge-base diff");
});
