// PLA-I78: Pruebas (CI) that tells the truth. The GitHub reads (checks per PR base, direct pushes, security settings,
// root files, workflow health, failing steps) against a fake GitHub shaped like a real project's, and the pure screen
// logic: proof per branch, the recommendation, where a tick lands, the security rows, the package manager, unused
// workflows, accepted risks, superseded failures. No database, no network.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { discoverGithub, readSecurity } = await import("../src/camino/github.js");
const EX = (await import(new URL("../ui/src/lib/camino-exigir.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-exigir.js");

type Json = any;
const ok = (data: unknown, status = 200, headers: Record<string, string> = {}) => ({ status, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null }, json: async () => data });
const no = (status: number, data: unknown = {}) => ({ status, headers: { get: () => null }, json: async () => data });
const NOW = new Date("2026-11-29T12:00:00Z");
const sha = (n: number) => n.toString(16).padStart(40, "0");
const MAIN = "f".repeat(40);
const SB = "e".repeat(40);

// Ten PRs into sandbox and seven into main (the three oldest from before CI existed). verify on every PR head;
// Vercel only reports on main's own commits, after a merge.
const pulls = [
  ...Array.from({ length: 10 }, (_, i) => ({ number: 100 - i, state: "closed", created_at: `2026-11-${String(28 - i).padStart(2, "0")}T00:00:00Z`, merged_at: `2026-11-${String(28 - i).padStart(2, "0")}T01:00:00Z`, head: { sha: sha(100 - i), ref: `plania/zig-${100 - i}` }, base: { ref: "sandbox" } })),
  ...Array.from({ length: 7 }, (_, i) => ({ number: 50 - i, state: i === 0 ? "open" : "closed", created_at: `2026-11-${String(27 - i * 3).padStart(2, "0")}T00:00:00Z`, merged_at: i === 0 ? null : `2026-11-${String(27 - i * 3).padStart(2, "0")}T02:00:00Z`, head: { sha: sha(50 - i), ref: "sandbox" }, base: { ref: "main" } })),
];
const MIG_YML = "name: Production migrations\non: workflow_dispatch\njobs:\n  migrate:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm run db:migrate\n        env:\n          DATABASE_URL: ${{ secrets.PROD_DATABASE_URL }}\n";
const preCi = new Set([sha(44), sha(45), sha(46)]);
function fakeGithub(over: { alerts?: number; fixes?: Json; admin?: boolean; scopes?: string; alertsList?: Json[] } = {}) {
  const calls: string[] = [];
  return {
    calls,
    api: {
      source: "test",
      call: async (_m: string, p: string) => {
        calls.push(p);
        const R = "/repos/acme/zigzag";
        if (p === "/user") return ok({ login: "acme" }, 200, { "x-oauth-scopes": over.scopes ?? "repo, workflow" });
        if (p.startsWith("/user/repos")) return ok([]);
        if (p === R) return ok({ full_name: "acme/zigzag", private: false, default_branch: "main", html_url: "https://github.com/acme/zigzag", permissions: { admin: over.admin ?? true, push: true }, security_and_analysis: { dependabot_security_updates: { status: "disabled" } } });
        if (p.startsWith(`${R}/branches`)) return ok([{ name: "main", commit: { sha: MAIN }, protected: false }, { name: "sandbox", commit: { sha: SB }, protected: false }]);
        if (p.startsWith(`${R}/compare/`)) return ok({ ahead_by: 0, behind_by: 0 });
        if (p.startsWith(`${R}/rulesets?`)) return ok([{ id: 3, name: "plania-main", enforcement: "active", target: "branch" }]);
        if (p.startsWith(`${R}/rulesets/3`)) return ok({ id: 3, name: "plania-main", enforcement: "active", target: "branch", conditions: { ref_name: { include: ["refs/heads/main"] } }, rules: [{ type: "pull_request", parameters: { required_approving_review_count: 0 } }, { type: "deletion" }, { type: "non_fast_forward" }], bypass_actors: [] });
        if (p.startsWith(`${R}/actions/workflows/1/runs?status=success`)) return ok({ total_count: 90 });
        if (p.startsWith(`${R}/actions/workflows/2/runs?status=success`)) return ok({ total_count: 0 });
        if (p.startsWith(`${R}/actions/workflows/1/runs`)) return ok({ total_count: 98, workflow_runs: [{ conclusion: "success", updated_at: "2026-11-28T00:00:00Z", created_at: "2026-11-28T00:00:00Z", event: "pull_request", html_url: "u1" }] });
        if (p.startsWith(`${R}/actions/workflows/2/runs`)) return ok({ total_count: 2, workflow_runs: [{ conclusion: "failure", updated_at: "2026-11-04T00:00:00Z", created_at: "2026-11-04T00:00:00Z", event: "workflow_dispatch", html_url: "u2" }] });
        if (p.startsWith(`${R}/actions/workflows`)) return ok({ workflows: [{ id: 1, name: "CI", path: ".github/workflows/ci.yml", state: "active" }, { id: 2, name: "Production migrations", path: ".github/workflows/migrate-production.yml", state: "active" }, { id: 3, name: "Dependabot Updates", path: "dynamic/dependabot/dependabot-updates", state: "active" }] });
        if (p.startsWith(`${R}/contents/.github/workflows/ci.yml`)) return ok({ content: Buffer.from("name: CI\non:\n  pull_request:\n    branches: [sandbox, main]\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n").toString("base64"), sha: "w1" });
        if (p.startsWith(`${R}/contents/.github/workflows/migrate-production.yml`)) return ok({ content: Buffer.from(MIG_YML).toString("base64"), sha: "m1" });
        if (p.startsWith(`${R}/contents/.github/dependabot.yml`)) return ok({ content: Buffer.from("version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule:\n      interval: weekly\n    open-pull-requests-limit: 0\n").toString("base64"), sha: "d1", path: ".github/dependabot.yml" });
        if (p.startsWith(`${R}/contents/?ref=`)) return ok([{ name: "package.json", type: "file" }, { name: "package-lock.json", type: "file" }, { name: "src", type: "dir" }]);
        if (p.startsWith(`${R}/contents/`)) return no(404);
        if (p.startsWith(`${R}/actions/runs?`))
          return ok({
            workflow_runs: [
              { id: 9, name: "CI", head_branch: "plania/zig-i42-1", event: "pull_request", status: "completed", conclusion: "failure", head_sha: sha(9), created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:05:00Z", run_attempt: 1, html_url: "r9", workflow_id: 1, pull_requests: [{ number: 657, base: { ref: "sandbox" } }] },
            ],
          });
        if (p.startsWith(`${R}/actions/runs/9/jobs`)) return ok({ jobs: [{ name: "verify", conclusion: "failure", steps: [{ name: "Typecheck", conclusion: "success" }, { name: "Production build", conclusion: "failure" }] }] });
        if (p.startsWith(`${R}/pulls?`)) return ok(pulls);
        const cr = /\/commits\/([0-9a-f]{40})\/check-runs/.exec(p);
        if (cr) {
          if (cr[1] === MAIN) return ok({ check_runs: [] });
          if (preCi.has(cr[1]!)) return ok({ check_runs: [] });
          return ok({ check_runs: [{ name: "verify", app: { slug: "github-actions" }, status: "completed", conclusion: cr[1] === sha(97) ? "failure" : "success", completed_at: "2026-11-27T00:00:00Z", started_at: null }] });
        }
        const st = /\/commits\/([0-9a-f]{40})\/status/.exec(p);
        if (st) return ok({ statuses: st[1] === MAIN ? [{ context: "Vercel", state: "success", updated_at: "2026-11-28T00:00:00Z" }] : [] });
        if (p.startsWith(`${R}/activity?ref=refs%2Fheads%2Fsandbox`)) return ok([{ timestamp: "2026-11-11T10:00:00Z", activity_type: "push", after: sha(7), actor: { login: "acme" } }]);
        if (p.startsWith(`${R}/activity`)) return ok([]);
        if (p === `${R}/vulnerability-alerts`) return over.alerts === 204 ? no(204) : no(over.alerts ?? 404, { message: "Vulnerability alerts are disabled." });
        if (p === `${R}/automated-security-fixes`) return over.fixes === undefined ? ok({ enabled: false, paused: false }) : over.fixes;
        if (p.startsWith(`${R}/dependabot/alerts`)) return ok(over.alertsList ?? []);
        if (p.startsWith(`${R}/commits?`)) return ok([]);
        return no(404);
      },
    },
  };
}

const readOf = (gh: Json, over: Json = {}): Json => ({
  slug: "zigzag",
  title: "Zigzag",
  version: 1,
  config: { model: "integ", branches: { published: "main", integration: "sandbox", work_pattern: "plania/<clave>" }, rules: {}, merge: {}, required_checks: {}, commits: {}, deps: { on: false, interval: "weekly", target: null, group: false, auto_patch: false }, envs: [], connections: {}, source: {}, ...(over.config ?? {}) },
  settings: { repo: "acme/zigzag", folder: "/x", no_code: false, release: null, capture: false, vercel: false },
  discovery: { checked_at: NOW.toISOString(), took_ms: 1, github: gh, mac: { folder: null, postgres: null, env_example: null, scripts: ["lint", "test", "dev", "db:seed"], folders: null, migrations: null, pm: "pnpm", ...(over.mac ?? {}) } },
  checked_at: NOW.toISOString(),
  checking: false,
  plania: { envs: [], note_stale: false, keys_store: "keychain" },
  proposals: [],
  history: [],
});

describe("PLA-I78-1: checks are offered per PR base, with proof", () => {
  test("discovery groups PR head checks by base and keeps Vercel as seen only on main's own commits", async () => {
    const { api } = fakeGithub();
    const g: Json = await discoverGithub(api, "acme/zigzag", ["main", "sandbox"], NOW);
    assert.ok(g.ok);
    const sb = g.pr_checks.find((x: Json) => x.base === "sandbox");
    assert.equal(sb.prs.length, 10);
    assert.ok(sb.prs.every((p: Json) => "verify" in p.checks));
    assert.ok(sb.prs.every((p: Json) => !("Vercel" in p.checks)));
    const vercel = g.checks.find((c: Json) => c.name === "Vercel");
    assert.deepEqual(vercel.branches, ["main"], "seen on main's head only");
    assert.ok(!g.checks.some((c: Json) => c.branches.some((b: string) => b.startsWith("pr:"))), "the internal per-PR marks never leak into branches");
  });

  test("proof: verify 10/10 into sandbox and 4/4 into main since CI exists; Vercel after merge only, greyed", async () => {
    const { api } = fakeGithub();
    const g: Json = await discoverGithub(api, "acme/zigzag", ["main", "sandbox"], NOW);
    const v = EX.proofOf(g, "verify", "sandbox");
    assert.deepEqual([v.seen, v.of, v.state, v.red], [10, 10, "ok", 1]);
    const vm = EX.proofOf(g, "verify", "main");
    assert.deepEqual([vm.seen, vm.of, vm.state], [4, 4, "ok"], "PRs from before CI existed do not count against it");
    const vc = EX.proofOf(g, "Vercel", "main");
    assert.equal(vc.state, "after_merge");
    assert.ok(!EX.requirable(vc));
    assert.equal(EX.proofOf(g, "Vercel", "sandbox").state, "never");
  });

  test("few PRs and a check missing on some are not requirable; an old read falls back to the branch's own commits", () => {
    const base = (prs: Json[]) => ({ checks: [{ name: "t", app: null, branches: ["main"], last_at: "" }], pr_checks: [{ base: "main", prs }] }) as Json;
    const pr = (has: boolean) => ({ number: 1, head: "x", state: "closed", created_at: "", merged_at: "", checks: has ? { t: "ok" } : {} });
    assert.equal(EX.proofOf(base([pr(true), pr(true)]), "t", "main").state, "few");
    const partial = EX.proofOf(base([pr(true), pr(false), pr(true), pr(true)]), "t", "main");
    assert.deepEqual([partial.seen, partial.of, partial.state], [3, 4, "partial"]);
    const old = EX.proofOf({ checks: [{ name: "t", app: null, branches: ["main"], last_at: "" }] } as Json, "t", "main");
    assert.ok(old.state === "old_read" && EX.requirable(old));
  });

  test("the recommendation proposes verify for sandbox and main, never Vercel, in one sentence", async () => {
    const { api } = fakeGithub();
    const g: Json = await discoverGithub(api, "acme/zigzag", ["main", "sandbox"], NOW);
    const rec = EX.recommendRequired(readOf(g), ["sandbox", "main"]);
    assert.deepEqual(rec, { sandbox: ["verify"], main: ["verify"] });
    assert.deepEqual(EX.recommendGroups(rec), [{ names: ["verify"], bases: ["sandbox", "main"] }]);
    const W = (await import(new URL("../ui/src/lib/camino-pruebas-words.ts", import.meta.url).href)).pruebasWords("es");
    assert.equal(W.recRequire(W.quoted(["verify"]), ["sandbox", "main"]), "Exigir «verify» para entrar a sandbox y a main");
  });
});

describe("PLA-I78-2: each tick says what rule it touches and what a new one brings", () => {
  test("main lands on the existing plania-main; sandbox creates plania-sandbox; a private free repo is Plania's own", async () => {
    const { api } = fakeGithub();
    const g: Json = await discoverGithub(api, "acme/zigzag", ["main", "sandbox"], NOW);
    const r = readOf(g);
    assert.deepEqual(EX.landingOf(r, "main"), { kind: "existing", name: "plania-main" });
    assert.deepEqual(EX.landingOf(r, "sandbox"), { kind: "new", name: "plania-sandbox" });
    assert.deepEqual(EX.landingOf(readOf({ ...g, rules: { available: false, reason: "plan", list: [] } }), "sandbox"), { kind: "plania_only" });
  });

  test("a new ruleset lists PR-only, no-delete and the checks; the extras can be switched off and the body follows", async () => {
    const { rulesetBody } = await import("../src/camino/changes.js");
    assert.deepEqual(EX.newRules({ on: true, pr: true, nodel: true, agents: false }, ["verify"]).map((x) => [x.id, x.on, x.optional]), [["pr", true, true], ["nodel", true, true], ["checks", true, false]]);
    const body = rulesetBody("sandbox", { on: true, pr: false, nodel: true, agents: false }, ["verify"]);
    assert.deepEqual(body.rules.map((x: Json) => x.type), ["deletion", "non_fast_forward", "required_status_checks"]);
    assert.deepEqual(body.bypass_actors, [], "nobody bypasses it");
  });

  test("recent direct pushes to the branch are named; the existing ruleset's rules read in words", async () => {
    const { api } = fakeGithub();
    const g: Json = await discoverGithub(api, "acme/zigzag", ["main", "sandbox"], NOW);
    const r = readOf(g);
    assert.deepEqual(EX.refusedPushes(r, "sandbox").map((x: Json) => [x.actor, x.sha.slice(-1)]), [["acme", "7"]]);
    assert.deepEqual(EX.refusedPushes(r, "main"), []);
    const rs = g.rules.list.find((x: Json) => x.name === "plania-main");
    assert.deepEqual(EX.ruleWords(rs).map((x) => x.id), ["pr", "approvals", "nodel", "noforce", "nobypass"]);
  });
});

const CI = (await import(new URL("../ui/src/lib/camino-ci.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-ci.js");
const FL = (await import(new URL("../ui/src/lib/camino-flujos.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-flujos.js");
const CAM = (await import(new URL("../ui/src/lib/camino.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino.js");
const PW = (await import(new URL("../ui/src/lib/camino-pruebas-words.ts", import.meta.url).href)).pruebasWords;
const zig = async (over: Json = {}) => {
  const { api } = fakeGithub(over);
  return (await discoverGithub(api, "acme/zigzag", ["main", "sandbox"], NOW)) as Json;
};

describe("PLA-I78-3: the real state of security and of the file", () => {
  test("alerts off, security updates off, version updates «apagadas (límite 0)» into main, npm only", async () => {
    const g = await zig();
    assert.deepEqual(g.security.alerts, { state: "off" });
    assert.equal(g.security.fixes.state, "off");
    assert.equal(g.security.open, null);
    assert.equal(g.security.open_reason, "off");
    const f = CI.readDependabot(g.dependabot.text);
    assert.deepEqual(f.entries.map((e) => [e.ecosystem, e.target, e.groups, e.limit]), [["npm", null, false, 0]]);
    assert.equal(CI.versionUpdatesOn(f), false);
    const form = CI.depsFormOf(f, "main");
    assert.deepEqual([form.on, form.target, form.group, form.interval], [false, "main", false, "weekly"], "the form starts from the file, never from a recommendation");
  });

  test("a token without the scope or admin right reads «no se pudo leer» with the reason, never «apagado»", async () => {
    const noScope = await zig({ scopes: "read:org" });
    assert.deepEqual(noScope.security.alerts, { state: "unknown", reason: "no_scope" });
    const noAdmin = await zig({ admin: false, fixes: no(404) });
    assert.deepEqual(noAdmin.security.alerts, { state: "unknown", reason: "no_admin" });
    assert.equal(noAdmin.security.fixes.state, "off", "the repo GET settles security updates when that endpoint is not readable");
    const w = PW("es").deps.reason;
    assert.match(w.no_scope, /gh auth refresh -h github\.com -s repo/);
  });

  test("alerts on: open alerts are counted by severity with their GitHub link", async () => {
    const g = await zig({ alerts: 204, fixes: ok({ enabled: true, paused: false }), alertsList: [{ security_vulnerability: { severity: "critical" } }, { security_vulnerability: { severity: "high" } }, { security_advisory: { severity: "low" } }] });
    assert.deepEqual(g.security.alerts, { state: "on" });
    assert.equal(g.security.fixes.state, "on");
    assert.deepEqual(g.security.open, { critical: 1, high: 1, medium: 0, low: 1, url: "https://github.com/acme/zigzag/security/dependabot" });
  });
});

describe("PLA-I78-4/6: Resumen asks for alerts, the permission, and shows open ones", () => {
  test("alerts off on a public repo is one «por mejorar» item; unknown shows the permission item instead", async () => {
    const off = CAM.findings(readOf(await zig()), NOW, "es");
    const a = off.find((f) => f.id === "alerts-off");
    assert.ok(a && a.sev === "warn" && a.fix?.go === "ci" && a.fix.focus === "ci-deps.alerts");
    assert.ok(!off.some((f) => f.id === "sec-unread"));
    const unknown = CAM.findings(readOf(await zig({ scopes: "read:org" })), NOW, "es");
    assert.ok(unknown.some((f) => f.id === "sec-unread" && f.sec === "conn"));
    assert.ok(!unknown.some((f) => f.id === "alerts-off"));
    const on = CAM.findings(readOf(await zig({ alerts: 204, alertsList: [] })), NOW, "es");
    assert.ok(!on.some((f) => f.id === "alerts-off" || f.id === "open-alerts"), "no alerts read never reads as an alert count");
    const priv = await zig();
    priv.repo.private = true;
    assert.ok(!CAM.findings(readOf(priv), NOW, "es").some((f) => f.id === "alerts-off"), "only where they are free");
  });

  test("open alerts show by severity in Resumen", async () => {
    const F = CAM.findings(readOf(await zig({ alerts: 204, alertsList: [{ security_vulnerability: { severity: "high" } }, { security_vulnerability: { severity: "medium" } }] })), NOW, "es");
    const o = F.find((f) => f.id === "open-alerts");
    assert.ok(o);
    assert.match(o.title, /^2 alertas/);
  });
});

describe("PLA-I78-7: true facts in Flujos", () => {
  test("the workflow's npm ci and the tracked package-lock.json win over an untracked pnpm-lock.yaml in the folder", async () => {
    const g = await zig();
    assert.equal(FL.pmOf(readOf(g, { mac: { pm: "pnpm" } })), "npm");
    const noWf = { ...g, workflow_files: [] };
    assert.equal(FL.pmOf(readOf(noWf, { mac: { pm: "pnpm" } })), "npm", "the tracked lockfile");
    assert.equal(FL.pmOf(readOf({ ...noWf, root_files: ["pnpm-lock.yaml"] }, { mac: { pm: "npm" } })), "pnpm");
    assert.equal(FL.pmOf(readOf({ ...noWf, root_files: null }, { mac: { pm: "yarn" } })), "yarn", "only then the folder");
  });

  test("Dependabot Updates has no file: it is a dynamic workflow, so 3 workflows show as 3 cards", async () => {
    const g = await zig();
    const cards = g.workflow_files.length + g.workflows.filter((x: Json) => FL.isDynamic(x.path)).length;
    assert.equal(g.workflows.length, 3);
    assert.equal(cards, g.workflows.length, "two files and Dependabot's card: the count matches the cards");
    assert.ok(FL.isDynamic("dynamic/dependabot/dependabot-updates") && !FL.isDynamic(".github/workflows/ci.yml"));
  });

  test("scripts marked unsafe never reach the add-step list", () => {
    const scripts = ["lint", "test", "dev", "db:seed", "deploy", "build"];
    assert.deepEqual(scripts.filter((s) => !CI.UNSAFE_SCRIPT.test(s)), ["lint", "test", "build"]);
  });
});

describe("PLA-I78-8: the card in plain words", () => {
  const WF = "name: CI\non:\n  pull_request:\n    branches: [sandbox, main, 'feat/**']\npermissions:\n  contents: read\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    services:\n      postgres:\n        image: postgres:16\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n      - run: npm ci\n      - name: Typecheck\n        run: npx tsc --noEmit\n      # No new migration drops data without saying so\n      - name: Migration safety\n        run: npm run check:migrations\n      - name: IDOR coverage gate\n        run: npm run check:idor-coverage\n      - name: Unit and database tests\n        run: npx jest --ci\n      - name: Production build\n        run: npm run build\n";
  test("one sentence from on:, services and the steps", () => {
    const wf = CI.readWorkflow(".github/workflows/ci.yml", WF);
    assert.equal(FL.sentenceOf(wf, "es"), "En cada propuesta a sandbox, main o feat/**, con postgres, corre 5 revisiones. Si una falla, la prueba «verify» se pone en rojo.");
  });

  test("each meaning says where it came from: the YAML comment, the script's comment, a known command, Plania", async () => {
    const g = await zig();
    g.workflow_files = [{ path: ".github/workflows/ci.yml", text: WF, sha: "w" }];
    const r = readOf(g, { mac: { script_cmds: { "check:idor-coverage": "node scripts/idor.mjs", build: "next build" }, script_notes: { "check:idor-coverage": "Every server action is checked against reading another company's data" } } });
    const wf = CI.readWorkflow(".github/workflows/ci.yml", WF);
    const steps = wf.jobs[0]!.steps;
    const m = (i: number) => FL.meaningOf(r, wf.path, "verify", steps[i]!, "es");
    assert.ok(FL.isSetup(steps[0]!) && FL.isSetup(steps[1]!) && FL.isSetup(steps[2]!));
    assert.deepEqual(m(3), { text: "El código no tiene errores de tipos", source: "known" });
    assert.deepEqual(m(4), { text: "No new migration drops data without saying so", source: "yaml" });
    assert.equal(m(5).source, "script");
    assert.deepEqual(m(6), { text: "Pasan las pruebas automáticas", source: "known" });
    assert.deepEqual(m(7), { text: "La app se construye como en producción", source: "known" });
    const id = FL.stepId(wf.path, "verify", steps[6]!);
    const r2 = readOf(g, { config: { meanings: { [id]: { text: "Pasan las pruebas con base de datos", by: "owner" } } } });
    assert.deepEqual(FL.meaningOf(r2, wf.path, "verify", steps[6]!, "es"), { text: "Pasan las pruebas con base de datos", source: "owner" });
  });

  test("the strip's «Exigida» reads the real state: required on sandbox and main, or on no branch", async () => {
    const g = await zig();
    assert.deepEqual(FL.requiredWhere(readOf(g), ["verify"]), []);
    assert.deepEqual(FL.requiredWhere(readOf(g, { config: { required_checks: { sandbox: ["verify"], main: ["verify"] } } }), ["verify"]).sort(), ["main", "sandbox"]);
  });

  test("the first comment of a script file, after a shebang, as one line", async () => {
    const { firstComment } = await import("../src/camino/mac.js");
    assert.equal(firstComment("#!/usr/bin/env node\n// Every server action is checked\n// against another company's data.\nimport x from 'y';\n"), "Every server action is checked against another company's data.");
    assert.equal(firstComment("/**\n * Fails when a migration drops a column.\n */\nexport {}\n"), "Fails when a migration drops a column.");
    assert.equal(firstComment("const a = 1;\n"), null);
  });
});

describe("PLA-I78-9/10: unused workflows and accepted risks", () => {
  const MIG = "name: Production migrations\non: workflow_dispatch\njobs:\n  migrate:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm run db:migrate\n        env:\n          DATABASE_URL: ${{ secrets.PROD_DATABASE_URL }}\n";
  test("a workflow that never passed is «sin uso», its warnings stop counting, and keeping it as a fallback keeps them quiet", async () => {
    const g = await zig();
    const r = readOf(g);
    const wf = CI.readWorkflow(".github/workflows/migrate-production.yml", MIG);
    const hl = FL.healthOf(r, wf.path, wf);
    assert.deepEqual([hl.unused, hl.h?.total, hl.h?.success, hl.missing], [true, 2, 0, ["PROD_DATABASE_URL"]]);
    assert.ok(!FL.healthOf(r, ".github/workflows/ci.yml", CI.readWorkflow(".github/workflows/ci.yml", g.workflow_files[0].text)).unused);
    assert.ok(!FL.openWarnings(r, NOW).some((x) => x.path === wf.path), "an unused workflow's warnings do not count");
  });

  test("an accepted risk lasts 90 days and comes back sooner when the file starts using a secret", async () => {
    const g = await zig();
    const path = ".github/workflows/ci.yml";
    const wf = CI.readWorkflow(path, g.workflow_files[0].text);
    const warn = CI.warnings(wf, { required: [], publicRepo: true, quietDays: 0 }, "es").find((x) => x.id === "unpinned")!;
    assert.ok(warn);
    const risk = { reason: "github_actions", note: "", fp: FL.riskFp(wf, warn), at: "2026-11-01T00:00:00Z", by: "owner" };
    const r = readOf(g, { config: { risks: { [FL.riskId(path, "unpinned")]: risk } } });
    assert.ok(FL.riskOf(r, path, wf, warn, NOW)?.live);
    assert.ok(!FL.openWarnings(r, NOW).some((x) => x.warn.id === "unpinned"), "it stops counting in Resumen");
    assert.equal(FL.riskOf(r, path, wf, warn, new Date("2026-02-01T00:00:00Z".replace("2026", "2027")))?.why, "expired");
    const withSecret = CI.readWorkflow(path, g.workflow_files[0].text.replace("- run: npm ci", "- run: npm ci\n        env:\n          TOKEN: ${{ secrets.NPM_TOKEN }}"));
    const warn2 = CI.warnings(withSecret, { required: [], publicRepo: true, quietDays: 0 }, "es").find((x) => x.id === "unpinned")!;
    assert.equal(FL.riskOf(r, path, withSecret, warn2, NOW)?.why, "changed");
    assert.ok(FL.openWarnings(readOf(g), NOW).some((x) => x.warn.id === "unpinned"), "not accepted: it counts");
    assert.ok(CAM.findings(readOf(g), NOW, "es").some((f) => f.id === "wf-warnings"));
  });
});

describe("PLA-I78-12: runs that tell the truth", () => {
  test("a failure fixed by a later green run or a merge offers no re-run; rows say from → to, PR and ticket, and the failing step", async () => {
    const g = await zig();
    const run = g.runs[0];
    assert.deepEqual(run.failed_step, { job: "verify", step: "Production build" });
    assert.deepEqual(run.pr, { number: 657, base: "sandbox" });
    const r = readOf(g);
    r.proposals = [{ number: 657, title: "x", url: "u", state: "merged", base_branch: "sandbox", head_branch: "plania/zig-i42-1", ci_state: null, task_key: "ZIG-I42-1", merged_at: "2026-11-21T00:00:00Z", updated_at: "" }];
    assert.deepEqual(FL.settledBy(r, run), { kind: "merged", number: 657 });
    assert.deepEqual(FL.routeOf(r, run), { from: "plania/zig-i42-1", to: "sandbox", pr: 657, ticket: "ZIG-I42-1" });
    g.runs.push({ ...run, id: 10, conclusion: "success", head_sha: "e08fe2a" + "0".repeat(33), created_at: "2026-11-20T01:00:00Z" });
    assert.deepEqual(FL.settledBy(readOf(g), run), { kind: "green", sha: "e08fe2a" + "0".repeat(33) });
    assert.equal(FL.failedStepText(r, run), "Production build");
    const w = PW("es").corridas;
    assert.match(w.summary(3, 2, 1, 0, 9, 30), /3 corridas en 30 días: 2 bien, 1 falló · 9 min/);
    assert.match(w.summary(1, 0, 2, 1, 1, 30), /1 corrida .* 2 fallaron, 1 inestable/);
  });
});

describe("PLA-I91-4: Pruebas as four numbers and one row per workflow", () => {
  test("the four numbers: workflows, required for the published branch, the last run, warnings that count", async () => {
    const g = await zig();
    const r = readOf(g, { config: { required_checks: { main: ["verify"], sandbox: ["verify", "lint"] } } });
    const n = FL.ciNumbers(r, NOW)!;
    assert.deepEqual([n.flows, n.branch, n.required], [3, "main", 1]);
    assert.deepEqual(n.last, { ok: false, at: "2026-11-20T00:05:00Z" });
    assert.equal(n.warnings, FL.openWarnings(r, NOW).length);
    assert.equal(FL.ciNumbers(readOf({ ok: false }), NOW), null);
  });

  test("a row's bars: the last 20 runs oldest first, from its health, else from the runs read", async () => {
    const g = await zig();
    const recent = Array.from({ length: 25 }, (_, i) => ({ conclusion: i === 0 ? "failure" : i === 1 ? null : "success", at: "2026-11-01T00:00:00Z" }));
    g.wf_health["1"] = { ...g.wf_health["1"], recent };
    const bars = FL.barsOf(readOf(g), ".github/workflows/ci.yml");
    assert.equal(bars.length, 20);
    assert.deepEqual(bars.slice(-3), ["ok", "other", "bad"], "newest last");
    delete g.wf_health["1"];
    assert.deepEqual(FL.barsOf(readOf(g), ".github/workflows/ci.yml"), ["bad"], "falls back to the runs read");
    assert.deepEqual(FL.barsOf(readOf(g), ".github/workflows/nope.yml"), []);
  });

  test("when it runs, in plain words; no «N de M pasaron» left", () => {
    const wf = CI.readWorkflow(".github/workflows/ci.yml", "name: CI\non:\n  pull_request:\n  workflow_dispatch:\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
    assert.equal(FL.whenOf(wf, "es"), "En cada propuesta a cualquier rama o cuando alguien lo pide a mano");
    assert.equal(FL.whenOf(wf, "en"), "On every PR into any branch or when someone runs it by hand");
    assert.equal((PW("es").ficha.health as Record<string, unknown>).counts, undefined);
    assert.equal(PW("es").ficha.write, "Explicar");
  });
});
