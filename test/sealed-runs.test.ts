// PLA-I83-7 (Trabajo encerrado): the pure rules of a sealed run on the Mac; the runner cases follow, set up as in
// test/runner.test.ts. PLA-I93-5: the hidden scenarios folder went with El mundo; a verifier and a worker get the same
// wall, Plania's checkout and every other Plania place denied.
import assert from "node:assert/strict";
import { test } from "node:test";
import { needs } from "./platform.js";
import { deniedBy } from "../src/runner/deny.js";
import { assertMacWall, macWall, parseSealedSettings, planiaPlaces, sealedFolderProblem, sealedKindOf, sealedModeOf, sealedSignInProblem } from "../src/runner/sealed.js";

const CHECKOUT = "/Users/x/plania";
const SHIM = `${CHECKOUT}/src/runner/heavy-shim.mjs`;
const wall = (extra: Partial<Parameters<typeof macWall>[0]> = {}) => macWall({ checkout: CHECKOUT, worktreesRoot: "/Users/x/wt", shim: SHIM, self: false, home: "/Users/x", ...extra });

test("I83-7: who is sealed (off, verifiers, all; never a question or a trial)", () => {
  const run = (role: string, o: { consulta?: boolean; trial?: boolean } = {}) => ({ role, consulta: !!o.consulta, trial: !!o.trial });
  assert.equal(sealedKindOf(null, run("qa")), null);
  assert.equal(sealedKindOf({}, run("taller")), null);
  assert.equal(sealedKindOf({ sealed: { runs: "off" } }, run("qa")), null);
  assert.equal(sealedKindOf({ sealed: { runs: "verifiers" } }, run("qa")), "verifier");
  assert.equal(sealedKindOf({ sealed: { runs: "verifiers" } }, run("taller")), null);
  assert.equal(sealedKindOf({ sealed: { runs: "all" } }, run("qa")), "verifier");
  assert.equal(sealedKindOf({ sealed: { runs: "all" } }, run("taller")), "worker");
  assert.equal(sealedKindOf({ sealed: { runs: "all" } }, run("po")), "worker");
  assert.equal(sealedKindOf({ sealed: { runs: "all" } }, run("po", { consulta: true })), null);
  assert.equal(sealedKindOf({ sealed: { runs: "all" } }, run("taller", { trial: true })), null);
  assert.equal(sealedModeOf({ sealed: { runs: "nope" as never } }), "off");
});

test("I83-7: parseSealedSettings takes runs, and the container's image and network (this fork)", () => {
  assert.deepEqual(parseSealedSettings({ runs: "all" }), { ok: true, settings: { runs: "all" } });
  assert.deepEqual(parseSealedSettings({}), { ok: true, settings: {} });
  assert.deepEqual(parseSealedSettings({ runs: "always" }), { ok: false, field: "settings.sealed.runs", hint: "off, verifiers, all" });
  assert.deepEqual(parseSealedSettings({ image: "x", network: "y" }), { ok: true, settings: { image: "x", network: "y" } });
  assert.equal(parseSealedSettings({ mounts: "x" }).ok, false);
  assert.equal(parseSealedSettings("all").ok, false);
  assert.equal(parseSealedSettings([]).ok, false);
});

test("I83-7 check 8: the wall denies Plania's checkout to the shell and to Read/Edit; the run's own copy stays readable", { skip: needs({ posix: true }) }, () => {
  const w = wall();
  assert.deepEqual(w.sandbox.filesystem.denyRead, [CHECKOUT]);
  assert.deepEqual(w.sandbox.filesystem.allowRead, [SHIM]);
  assert.ok(w.sandbox.filesystem.allowWrite.includes("/Users/x/wt/.plania-heavy/slots"));
  assert.ok(w.sandbox.filesystem.allowWrite.includes("/Users/x/.npm"));
  assert.equal(w.sandbox.enabled, true);
  assert.equal(w.sandbox.failIfUnavailable, true);
  assert.equal(w.sandbox.allowUnsandboxedCommands, false);
  assert.equal(w.sandbox.network.allowLocalBinding, true);
  assert.ok(!("excludedCommands" in w.sandbox));
  for (const [t, c] of [["Read", `${CHECKOUT}/.env`], ["Edit", `${CHECKOUT}/src/app.ts`], ["Write", `${CHECKOUT}/x.md`]] as const) {
    assert.notEqual(deniedBy(t, c, w.deny), null, `${t} ${c}`);
  }
  assert.equal(deniedBy("Read", "/Users/x/wt/tienda/PLA-1/src/a.ts", w.deny), null);
  assert.equal(deniedBy("Read", "/Users/x/.plania/scenarios/tienda/a.md", w.deny), null, "no scenarios folder is walled any more");
  // A run of Plania itself reaches its checkout's .git (its worktrees share it), and nothing else of the checkout.
  const self = wall({ self: true });
  assert.deepEqual(self.sandbox.filesystem.allowRead, [SHIM, `${CHECKOUT}/.git`]);
  assert.ok(self.sandbox.filesystem.allowWrite.includes(`${CHECKOUT}/.git`));
});

test("I83-7: assertMacWall refuses a wall that leaves the checkout open or lets a run read inside it", { skip: needs({ posix: true }) }, () => {
  const w = wall();
  assert.throws(() => assertMacWall({ ...w.sandbox, filesystem: { ...w.sandbox.filesystem, allowRead: [SHIM, `${CHECKOUT}/src`] } }, CHECKOUT, SHIM), /may not read/);
  assert.throws(() => assertMacWall({ ...w.sandbox, filesystem: { ...w.sandbox.filesystem, denyRead: [] } }, CHECKOUT, SHIM), /not denied/);
  assert.doesNotThrow(() => assertMacWall(w.sandbox, CHECKOUT, SHIM));
  assert.doesNotThrow(() => assertMacWall(wall({ self: true }).sandbox, CHECKOUT, SHIM));
});

test("I83-7: sign-in by subscription only, and the run's folder outside Plania's checkout", { skip: needs({ posix: true }) }, () => {
  assert.equal(sealedSignInProblem({}), null);
  assert.equal(sealedSignInProblem({ CLAUDE_CODE_OAUTH_TOKEN: "x" }), null);
  assert.match(sealedSignInProblem({ ANTHROPIC_API_KEY: "k" })!, /subscription/);
  assert.match(sealedSignInProblem({ CLAUDE_CODE_USE_BEDROCK: "1" })!, /subscription/);
  assert.match(sealedSignInProblem({ CLAUDE_CODE_USE_VERTEX: "1" })!, /subscription/);
  assert.equal(sealedFolderProblem("/Users/x/wt/tienda/PLA-1", CHECKOUT), null);
  assert.match(sealedFolderProblem(CHECKOUT, CHECKOUT)!, /hidden folder/);
  assert.match(sealedFolderProblem(`${CHECKOUT}/sub`, CHECKOUT)!, /hidden folder/);
  assert.equal(sealedFolderProblem("/Users/x/plania-wt", CHECKOUT), null);
});

// PLA-257: a second Plania server on the same Mac walled only its own checkout, so its runs could read the first
// install's .env; and ~/.config/plania (the GitHub token file) and ~/.plania were open to every walled run.
const HOME = "/Users/x";
const files = (m: Record<string, string>) => (f: string) => m[f] ?? null;
test("PLA-257: planiaPlaces finds the installs the Mac records and Plania's own folders, never a run's own", { skip: needs({ posix: true }) }, () => {
  const plist = `<plist><dict><key>Label</key><string>com.plania.server</string><key>WorkingDirectory</key><string>/Users/x/Developer/plania &amp; co</string></dict></plist>`;
  const read = files({
    [`${HOME}/Library/LaunchAgents/com.plania.server.plist`]: plist,
    [`${HOME}/.config/plania/last-good.json`]: JSON.stringify({ root: "/Users/x/Developer/plania-live" }),
    "/tmp/second/last-good.json": JSON.stringify({ root: "/Users/x/plania-second" }),
  });
  const places = planiaPlaces({ checkout: "/Users/x/plania-second", worktreesRoot: "/Users/x/plania/worktrees", env: { PLANIA_LAST_GOOD_FILE: "/tmp/second/last-good.json" }, home: HOME, read });
  assert.deepEqual(places, ["/Users/x/.config/plania", "/Users/x/.plania", "/Users/x/Developer/plania & co", "/Users/x/Developer/plania-live"]);
  // Nothing recorded: only Plania's own folders.
  assert.deepEqual(planiaPlaces({ checkout: CHECKOUT, worktreesRoot: "/Users/x/wt", env: {}, home: HOME, read: () => null }), ["/Users/x/.config/plania", "/Users/x/.plania"]);
  // Never the home, a folder that holds it, a relative path, a broken record, or a place holding the worktrees.
  const odd = files({
    [`${HOME}/.config/plania/last-good.json`]: JSON.stringify({ root: "/Users" }),
    "/e/last-good.json": "{not json",
    [`${HOME}/Library/LaunchAgents/com.plania.server.plist`]: "<key>WorkingDirectory</key><string>relative/dir</string>",
  });
  assert.deepEqual(planiaPlaces({ checkout: CHECKOUT, worktreesRoot: "/Users/x/.plania/wt", env: { PLANIA_LAST_GOOD_FILE: "/e/last-good.json" }, home: HOME, read: odd }), ["/Users/x/.config/plania"]);
});

test("PLA-257: the wall denies every other Plania place to the shell and to Read/Edit", { skip: needs({ posix: true }) }, () => {
  const OTHER = "/Users/x/Developer/plania-live";
  const w = wall({ others: [OTHER, `${HOME}/.config/plania`, `${HOME}/.plania`, CHECKOUT] });
  assert.deepEqual(w.sandbox.filesystem.denyRead, [CHECKOUT, OTHER, `${HOME}/.config/plania`, `${HOME}/.plania`], "the checkout once");
  for (const c of [`${OTHER}/.env`, `${OTHER}/src/a.ts`, `${HOME}/.config/plania/github-token`, `${HOME}/.plania/capture/x`, `${HOME}/.plania/scenarios/tienda/a.md`]) {
    assert.notEqual(deniedBy("Read", c, w.deny), null, c);
    assert.notEqual(deniedBy("Write", c, w.deny), null, c);
  }
  assert.equal(deniedBy("Read", "/Users/x/wt/tienda/PLA-1/src/a.ts", w.deny), null, "its own copy stays readable");
  // Without others the wall is what it was.
  assert.deepEqual(wall().deny, wall({ others: [] }).deny);
});
