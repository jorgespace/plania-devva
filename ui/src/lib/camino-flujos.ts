// PLA-I78-7..10: Pruebas › Flujos in plain words, the pure part. The package manager the repo really uses, what each
// step is for (where that meaning came from), the one-sentence summary and the strip file → job → check → required,
// each workflow's health and whether it is used at all, and warnings the owner accepted (90 days, back sooner when the
// facts it was accepted on change). Tested in test/i78-pruebas.test.ts.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { depsFormOf, readDependabot, readWorkflow, warnings, type Step, type Warn, type Workflow } from "./camino-ci.js";
import type { AcceptedRisk, CaminoRead, DiscoveryGithub, GhWfHealth } from "./camino-types.js";

type Gh = Extract<DiscoveryGithub, { ok: true }>;
const gh = (r: CaminoRead): Gh | null => (r.discovery?.github.ok ? r.discovery.github : null);
export type Pm = "npm" | "pnpm" | "yarn";

/** PLA-I78-7: the package manager, from what the repo itself says: its workflows' install step first, then the
 * lockfile tracked at the root of the default branch, and only then this Mac's folder (which may hold an untracked one). */
export function pmOf(r: CaminoRead): Pm {
  const g = gh(r);
  for (const f of g?.workflow_files ?? []) {
    if (/\bpnpm\/action-setup\b|\bpnpm (install|i)\b|cache:\s*pnpm/.test(f.text)) return "pnpm";
    if (/\byarn (install|--frozen)|cache:\s*yarn/.test(f.text)) return "yarn";
    if (/\bnpm (ci|install|i)\b|cache:\s*npm/.test(f.text)) return "npm";
  }
  const root = g?.root_files;
  if (root) {
    if (root.includes("pnpm-lock.yaml")) return "pnpm";
    if (root.includes("yarn.lock")) return "yarn";
    if (root.includes("package-lock.json") || root.includes("npm-shrinkwrap.json")) return "npm";
  }
  return r.discovery?.mac.pm ?? "npm";
}

/** PLA-I78-7: a workflow GitHub runs without a file in the repo (Dependabot Updates, Pages…). */
export const isDynamic = (path: string): boolean => !path.startsWith(".github/workflows/");

/** PLA-I78-8: a step that only prepares the machine (checkout, set up a language, install, cache). */
export function isSetup(s: Step): boolean {
  if (s.uses) return /^actions\/(checkout|setup-[\w-]+|cache)@|^pnpm\/action-setup@|^oven-sh\/setup-bun@|^denoland\/setup-deno@/.test(s.uses);
  return /^\s*(npm (ci|install|i)|pnpm (install|i)|yarn( install)?|bun install|pip install|corepack enable)\b/.test(s.run ?? "");
}

/** The package.json script a run line calls (npm run x, npm test, pnpm x, yarn x), or null. */
export function scriptOf(run: string | null): string | null {
  if (!run) return null;
  const m = /^\s*(?:npm\s+run(?:-script)?|pnpm(?:\s+run)?|yarn(?:\s+run)?|bun\s+run)\s+([\w:.@/-]+)/.exec(run) ?? /^\s*npm\s+(test|start)\b/.exec(run);
  return m ? m[1]! : null;
}

export type MeaningSource = "owner" | "agent" | "yaml" | "script" | "known" | "none";
export const stepId = (path: string, job: string, s: Step): string => path + "#" + job + "#" + (s.name ?? s.run ?? s.uses ?? String(s.i)).slice(0, 200);

/** PLA-I78-8: what a step is for, and where that came from: written in Plania (by the owner or an agent), then the
 * comment above it in the YAML, then the first comment of the script it runs, then a known command. */
export function meaningOf(r: CaminoRead, path: string, job: string, s: Step, language: Language = getLanguage()): { text: string | null; source: MeaningSource } {
  const stored = r.config.meanings?.[stepId(path, job, s)];
  if (stored) return { text: stored.text, source: stored.by };
  if (s.note) return { text: s.note, source: "yaml" };
  const script = scriptOf(s.run);
  const mac = r.discovery?.mac;
  if (script && mac?.script_notes?.[script]) return { text: mac.script_notes[script]!, source: "script" };
  const cmd = (script && mac?.script_cmds?.[script]) || "";
  const known = knownMeaning([s.name ?? "", s.run ?? "", script ?? "", cmd].join(" "), language);
  return known ? { text: known, source: "known" } : { text: null, source: "none" };
}

// ---- an agent fills the gaps once (PLA-I89-5; the server side is src/camino/meanings.ts)
/** The ids of the steps on a workflow's row (setup steps sit behind «Preparar la máquina») nobody explained yet. */
export function gapsOf(r: CaminoRead, path: string, wf: Workflow): string[] {
  return wf.jobs.flatMap((j) => j.steps.filter((s) => !isSetup(s) && meaningOf(r, path, j.id, s).source === "none").map((s) => stepId(path, j.id, s)));
}
/** As the server's ASK_STALE_MS: an ask unanswered for longer no longer holds the button. */
export const ASK_STALE_MS = 30 * 60_000;
/** «asking» while the agent the owner's ask woke has not answered (the row says so instead of the button). */
export function askOf(r: CaminoRead, path: string, now: Date): "asking" | "none" {
  const a = r.config.meanings_asked?.[path];
  return a && !a.done_at && now.getTime() - Date.parse(a.at) <= ASK_STALE_MS ? "asking" : "none";
}
/** Some workflow waits for its agent: the read is fetched again until it answers. */
export const meaningsAsking = (r: CaminoRead | undefined, now: Date): boolean => !!r && Object.keys(r.config.meanings_asked ?? {}).some((p) => askOf(r, p, now) === "asking");

// ---- PLA-I89-5 (PLA-I78-13): the unpinned-actions warning links to Actualizaciones' github-actions switch
/** Where Pruebas › Actualizaciones lands on that switch (#ci-deps.<anchor>, as the Resumen links do). */
export const ACTIONS_ANCHOR = "#ci-deps.actions";
/** The link under a warning: only the unpinned one, and only while the dependency bot does not watch the actions
 * (pinning them without it freezes them). Null otherwise, or when GitHub was not read. */
export function pinLinkOf(r: CaminoRead, warn: Pick<Warn, "id">): string | null {
  const g = gh(r);
  if (warn.id !== "unpinned" || !g) return null;
  const text = g.dependabot?.text ?? "";
  const watched = depsFormOf(text ? readDependabot(text) : null, g.repo.default_branch).actions;
  return watched ? null : ACTIONS_ANCHOR;
}

const KNOWN: [RegExp, keyof (typeof FLUJOS_WORDS)["es"]["known"]][] = [
  [/\btsc\b|typecheck|type-check|check-types|types?:check/i, "types"],
  [/\blint\b|eslint|biome (check|lint)|oxlint/i, "lint"],
  [/prettier.*--check|format:check|fmt --check/i, "format"],
  [/playwright|cypress|\be2e\b/i, "e2e"],
  [/\bmigrat/i, "migrate"],
  [/\baudit\b/i, "audit"],
  [/\b(jest|vitest|mocha|ava|node --test|pytest|go test|cargo test)\b|\btest\b/i, "test"],
  [/\bbuild\b|next build|vite build/i, "build"],
];
export function knownMeaning(text: string, language: Language = getLanguage()): string | null {
  const k = KNOWN.find(([re]) => re.test(text));
  return k ? words(FLUJOS_WORDS, language).known[k[1]] : null;
}

/** Branches where a rule or Camino requires any of these check names. */
export function requiredWhere(r: CaminoRead, names: string[]): string[] {
  const g = gh(r);
  const out = new Set<string>();
  for (const [b, list] of Object.entries(r.config.required_checks)) if (list.some((n) => names.includes(n))) out.add(b);
  for (const x of g?.rules.list ?? []) if (x.enforcement === "active" && x.required_checks.some((n) => names.includes(n))) for (const b of x.branches) out.add(b.replace(/^~DEFAULT_BRANCH$/, g!.repo.default_branch));
  return [...out];
}

/** PLA-I78-8: the one sentence that says when the workflow runs, how many checks it makes and which check turns red. */
export function sentenceOf(wf: Workflow, language: Language = getLanguage()): string {
  const w = words(FLUJOS_WORDS, language).sentence;
  const when: string[] = [];
  const list = (v: string[] | "*") => (v === "*" ? w.any : w.join(v));
  if (wf.on.pr) when.push(w.pr(list(wf.on.pr)));
  if (wf.on.push) when.push(w.push(list(wf.on.push)));
  if (wf.on.schedule.length) when.push(w.schedule);
  if (wf.on.dispatch) when.push(w.dispatch);
  const steps = wf.jobs.flatMap((j) => j.steps).filter((s) => !isSetup(s) && !s.off).length;
  const services = [...new Set(wf.jobs.flatMap((j) => j.services ?? []))];
  // A check only turns a PR red when the workflow runs on PRs.
  const names = wf.on.pr ? wf.checkNames.filter((n) => n !== "ci-ok" || wf.checkNames.length === 1) : [];
  return w.full(when.length ? w.join(when) : w.never, steps, services, names);
}

/** PLA-I78-9: a workflow's health from GitHub: never ran or never passed is «sin uso»; kept on purpose is a fallback. */
export type Health = { h: GhWfHealth | null; unused: boolean; kept: boolean; missing: string[] };
export function healthOf(r: CaminoRead, path: string, wf: Workflow): Health {
  const g = gh(r);
  const id = g?.workflows.find((x) => x.path === path)?.id;
  const h = id !== undefined ? (g?.wf_health?.[String(id)] ?? null) : null;
  const kept = !!r.config.kept_flows?.includes(path);
  const unused = !!h && h.success === 0;
  return { h, unused, kept, missing: unused ? wf.secrets : [] };
}

// ---- accepted risks (PLA-I78-10)
export const RISK_DAYS = 90;
export const riskId = (path: string, warn: Warn["id"]): string => path + "#" + warn;
/** The facts a risk is accepted on: the warning's own detail, the secrets the workflow reads and its permissions. A
 * step that starts using a secret, or wider permissions, changes it and the warning comes back. */
export const riskFp = (wf: Workflow, warn: Warn): string => JSON.stringify([warn.detail, [...wf.secrets].sort(), wf.permissions]);
export type RiskState = { risk: AcceptedRisk; live: boolean; why: "ok" | "expired" | "changed"; until: string };
export function riskOf(r: CaminoRead, path: string, wf: Workflow, warn: Warn, now: Date): RiskState | null {
  const risk = r.config.risks?.[riskId(path, warn.id)];
  if (!risk) return null;
  const until = new Date(new Date(risk.at).getTime() + RISK_DAYS * 86_400_000);
  const why = risk.fp !== riskFp(wf, warn) ? "changed" : until <= now ? "expired" : "ok";
  return { risk, live: why === "ok", why, until: until.toISOString() };
}

/** PLA-I78-9/10: the warnings that still count: not accepted (or accepted but back), in a workflow that is used. */
export function openWarnings(r: CaminoRead, now: Date): { path: string; warn: Warn }[] {
  const g = gh(r);
  if (!g) return [];
  const required = [...new Set([...Object.values(r.config.required_checks).flat(), ...g.rules.list.filter((x) => x.enforcement === "active").flatMap((x) => x.required_checks)])];
  const lastCommit = g.commits[0]?.date;
  const quietDays = lastCommit ? Math.floor((now.getTime() - new Date(lastCommit).getTime()) / 86_400_000) : null;
  const out: { path: string; warn: Warn }[] = [];
  for (const f of g.workflow_files) {
    const wf = readWorkflow(f.path, f.text);
    const hl = healthOf(r, f.path, wf);
    if (hl.unused || hl.kept) continue;
    for (const warn of warnings(wf, { required, publicRepo: !g.repo.private, quietDays })) if (!riskOf(r, f.path, wf, warn, now)?.live) out.push({ path: f.path, warn });
  }
  return out;
}

// ---- the Pruebas rows (PLA-I91-4)
export type Bar = "ok" | "bad" | "other";
const barOf = (c: string | null): Bar => (c === "success" ? "ok" : c === "failure" ? "bad" : "other");

/** PLA-I91-4: a workflow's last runs, oldest first, one bar each: its 90-day health when GitHub gave it, else the runs
 * read for the page. */
export function barsOf(r: CaminoRead, path: string, n = 20): Bar[] {
  const g = gh(r);
  const id = g?.workflows.find((x) => x.path === path)?.id;
  if (id === undefined) return [];
  const h = g?.wf_health?.[String(id)];
  const recent = h?.recent.length ? h.recent.map((x) => x.conclusion) : (g?.runs ?? []).filter((x) => x.workflow_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((x) => x.conclusion);
  return recent.slice(0, n).reverse().map(barOf);
}

/** The check names required to enter a branch: Camino's record, then the active rulesets that cover it. */
export function requiredOn(r: CaminoRead, branch: string): string[] {
  const g = gh(r);
  const out = new Set(r.config.required_checks[branch] ?? []);
  for (const x of g?.rules.list ?? []) {
    const covers = x.branches.some((b) => b === branch || b === "~ALL" || (b === "~DEFAULT_BRANCH" && g!.repo.default_branch === branch));
    if (x.enforcement === "active" && covers) for (const n of x.required_checks) out.add(n);
  }
  return [...out];
}

/** PLA-I91-4: the four numbers on top of Pruebas: workflows, checks required for the published branch, the last run of
 * any workflow (passed, failed, or still going) and the warnings that still count. */
export type CiNumbers = { flows: number; branch: string; required: number; last: { ok: boolean | null; at: string } | null; warnings: number };
export function ciNumbers(r: CaminoRead, now: Date): CiNumbers | null {
  const g = gh(r);
  if (!g) return null;
  const branch = r.config.branches.published;
  const flows = new Set([...g.workflows.map((x) => x.path), ...g.workflow_files.map((x) => x.path)]).size;
  const latest = [...g.runs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const last = latest ? { ok: latest.conclusion === "success" ? true : latest.conclusion === "failure" ? false : null, at: latest.updated_at ?? latest.created_at } : null;
  return { flows, branch, required: requiredOn(r, branch).length, last, warnings: openWarnings(r, now).length };
}

/** PLA-I91-4: when a workflow runs, in plain words, for its row («En cada propuesta a cualquier rama»). */
export function whenOf(wf: Workflow, language: Language = getLanguage()): string {
  const w = words(FLUJOS_WORDS, language).sentence;
  const list = (v: string[] | "*") => (v === "*" ? w.any : w.join(v));
  const when: string[] = [];
  if (wf.on.pr) when.push(w.pr(list(wf.on.pr)));
  if (wf.on.push) when.push(w.push(list(wf.on.push)));
  if (wf.on.schedule.length) when.push(w.schedule);
  if (wf.on.dispatch) when.push(w.dispatch);
  const s = when.length ? w.join(when) : w.never;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const FLUJOS_WORDS = defineWords({
  es: {
    known: {
      types: "El código no tiene errores de tipos",
      lint: "Sigue las reglas de estilo",
      format: "El formato del código está bien",
      e2e: "La app funciona en un navegador de prueba",
      migrate: "Las migraciones de la base corren bien",
      audit: "Ningún paquete tiene un fallo de seguridad conocido",
      test: "Pasan las pruebas automáticas",
      build: "La app se construye como en producción",
    },
    sentence: {
      pr: (b: string) => "en cada propuesta a " + b,
      push: (b: string) => "en cada empuje a " + b,
      schedule: "con horario",
      dispatch: "cuando alguien lo pide a mano",
      never: "nunca solo",
      any: "cualquier rama",
      join: (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : xs.slice(0, -1).join(", ") + " o " + xs[xs.length - 1]),
      full: (when: string, steps: number, services: string[], names: string[]) =>
        when.charAt(0).toUpperCase() +
        when.slice(1) +
        (services.length ? ", con " + services.join(" y ") + "," : "") +
        (steps ? " corre " + steps + (steps === 1 ? " revisión." : " revisiones.") : " prepara la máquina y termina.") +
        (names.length ? " Si una falla, " + (names.length === 1 ? "la prueba «" + names[0] + "» se pone" : "las pruebas «" + names.join("», «") + "» se ponen") + " en rojo." : ""),
    },
  },
  en: {
    known: {
      types: "The code has no type errors",
      lint: "It follows the style rules",
      format: "The code is formatted",
      e2e: "The app works in a test browser",
      migrate: "The database migrations run",
      audit: "No package has a known security flaw",
      test: "The automated tests pass",
      build: "The app builds as in production",
    },
    sentence: {
      pr: (b: string) => "on every PR into " + b,
      push: (b: string) => "on every push to " + b,
      schedule: "on a schedule",
      dispatch: "when someone runs it by hand",
      never: "never on its own",
      any: "any branch",
      join: (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1]),
      full: (when: string, steps: number, services: string[], names: string[]) =>
        when.charAt(0).toUpperCase() +
        when.slice(1) +
        (services.length ? ", with " + services.join(" and ") + "," : "") +
        (steps ? " it runs " + steps + (steps === 1 ? " check." : " checks.") : " it prepares the machine and stops.") +
        (names.length ? " If one fails, " + (names.length === 1 ? "the check «" + names[0] + "» turns" : "the checks «" + names.join("», «") + "» turn") + " red." : ""),
    },
  },
});

// ---- runs (PLA-I78-12)
type Run = Gh["runs"][number];
/** A failure that a later green run of the same workflow on the same branch, or a merge of that branch, already
 * settled: re-running it proves nothing. */
export type Settled = { kind: "green"; sha: string } | { kind: "merged"; number: number | null } | null;
export function settledBy(r: CaminoRead, run: Run): Settled {
  if (run.conclusion !== "failure") return null;
  const g = gh(r);
  const later = (g?.runs ?? []).find((x) => x.branch === run.branch && (x.workflow_id ?? x.name) === (run.workflow_id ?? run.name) && x.conclusion === "success" && x.created_at > run.created_at);
  if (later) return { kind: "green", sha: later.head_sha };
  const prop = r.proposals.find((p) => p.head_branch === run.branch && p.merged_at);
  if (prop) return { kind: "merged", number: prop.number };
  const pr = g?.pr_checks?.flatMap((b) => b.prs).find((p) => p.head === run.branch && p.merged_at);
  if (pr) return { kind: "merged", number: pr.number };
  return null;
}
/** Where a run's change goes: its PR's base, or the branch itself for a push. */
export function routeOf(r: CaminoRead, run: Run): { from: string; to: string | null; pr: number | null; ticket: string | null } {
  const prop = r.proposals.find((p) => p.head_branch === run.branch && (!run.pr || p.number === run.pr.number));
  const to = run.pr?.base ?? prop?.base_branch ?? null;
  return { from: run.branch, to: run.event === "push" ? null : to, pr: run.pr?.number ?? prop?.number ?? null, ticket: prop?.task_key ?? null };
}
/** The failing step in plain words when Flujos has a meaning for it. */
export function failedStepText(r: CaminoRead, run: Run): string | null {
  const f = run.failed_step;
  if (!f) return null;
  const g = gh(r);
  const wfFile = g?.workflow_files.find((x) => g.workflows.find((w) => w.id === run.workflow_id)?.path === x.path);
  if (wfFile && f.step) {
    const wf = readWorkflow(wfFile.path, wfFile.text);
    for (const j of wf.jobs) {
      const s = j.steps.find((st) => st.name === f.step || st.run === f.step || ("Run " + (st.run ?? "")).startsWith(f.step));
      if (s) {
        const m = meaningOf(r, wfFile.path, j.id, s);
        if (m.text) return f.step + " (" + m.text.charAt(0).toLowerCase() + m.text.slice(1) + ")";
      }
    }
  }
  return f.step || f.job;
}
