// PLA-I87-6 (fork PLA-34): a run's settings refuse reading or searching the owner's personal folders (Documents,
// Desktop, Downloads, Library with iCloud), in the forms a run writes them (~, $HOME, the absolute path), and a search
// of the whole home or of the Mac's index. A folder that holds the project's repo or the run's copy stays open. The run
// prompt names the actor (PLA-183) and the PO prompt says where sources live.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DENY_RULES, deniedBy, denySettings, personalRulesFor } from "../src/runner/deny.js";
import { runActor } from "../src/runner/run-actor.js";

const HOME = "/Users/ana";
const settingsFor = (keep: string[]) => denySettings([], personalRulesFor(HOME, keep)).permissions.deny;
const ordinary = [`${HOME}/Developer/Projects/tienda`, `${HOME}/Developer/.plania-worktrees/tienda/TND-1`, `${HOME}/Developer/.plania-worktrees`, `${HOME}/Developer/Projects/plania`];

test("#2 the generated settings refuse the personal folders in every spelling, and searching the whole Mac", () => {
  const deny = settingsFor(ordinary);
  for (const [t, c] of [
    ["Read", "~/Documents/propuesta.pdf"],
    ["Read", `${HOME}/Desktop/notas.txt`],
    ["Read", `${HOME}/Downloads/propuesta.pdf`],
    ["Read", `${HOME}/Library/Mobile Documents/com~apple~CloudDocs/propuesta.pdf`],
    ["Grep", `${HOME}/Documents`],
    ["Glob", "~/Downloads/*.pdf"],
    ["Bash", "find ~/Documents -name '*.pdf'"],
    ["Bash", `ls ${HOME}/Desktop`],
    ["Bash", "ls $HOME/Downloads"],
    ["Bash", `find "${HOME}/Library/Mobile Documents" -iname '*propuesta*'`],
    ["Bash", "cd /tmp && mdfind propuesta"],
    ["Bash", "find ~ -name '*.pdf'"],
    ["Bash", "find $HOME -iname propuesta*"],
  ] as const) {
    assert.notEqual(deniedBy(t, c, deny), null, `${t} ${c}`);
  }
});

test("#2b a run's own work still passes", () => {
  const deny = settingsFor(ordinary);
  for (const [t, c] of [
    ["Read", `${HOME}/Developer/.plania-worktrees/tienda/TND-1/src/a.ts`],
    ["Bash", "pnpm test"],
    ["Bash", "find . -name '*.ts'"],
    ["Bash", `find ${HOME}/Developer/.plania-worktrees/tienda/TND-1 -name '*.md'`],
    ["Bash", "git status"],
  ] as const) {
    assert.equal(deniedBy(t, c, deny), null, `${t} ${c}`);
  }
});

test("#2c a project kept in ~/Documents leaves that folder open (a deny always wins) and the others shut", () => {
  const repo = `${HOME}/Documents/code/tienda`;
  const deny = settingsFor([repo, `${HOME}/Developer/.plania-worktrees/tienda/TND-1`]);
  assert.equal(deniedBy("Read", `${repo}/README.md`, deny), null);
  assert.equal(deniedBy("Bash", `cat ${repo}/package.json`, deny), null);
  assert.equal(deniedBy("Bash", "ls ~/Documents/code/tienda", deny), null);
  assert.notEqual(deniedBy("Read", `${HOME}/Downloads/propuesta.pdf`, deny), null);
  assert.notEqual(deniedBy("Bash", "mdfind propuesta", deny), null, "the Mac's index stays shut");
  assert.ok(!deny.some((r) => r.includes("/Documents")), "no rule left on Documents");
});

test("every run carries the display rules; the page's group is part of DENY_RULES", () => {
  assert.ok(DENY_RULES.includes("Read(~/Documents/**)"));
  assert.ok(DENY_RULES.includes("Bash(mdfind*)"));
});

test("#1 the run prompt names the actor to use (PLA-183)", () => {
  assert.match(runActor("run-0123456789abcdef"), /^actor session_id run-0123456789abcdef \(leave agent and machine out/);
});

test("#3 the PO prompt says sources live in Plania and the copy, and to ask instead of searching the Mac", () => {
  const po = readFileSync(new URL("../kit/roles/product-owner.md", import.meta.url), "utf8");
  assert.match(po, /Where sources live/);
  assert.match(po, /never search the owner's Mac/i);
});
