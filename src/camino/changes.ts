// PLA-I68-3: Camino's change set. The screen collects edits and sends them together; the server applies them in
// dependency order (Plania, then the services, then GitHub's API, then PRs with a diff), one at a time, and stops at the
// first failure with its reason: what came before stays applied (each is in Historial with how to undo it), nothing
// after it runs. Plania never writes to the published branch: a repo file only changes by a PR opened with the
// owner's token (F4/F5 add those kinds). Every GitHub call goes through the project's client (src/camino/store.ts).
import { z } from "zod";
import type { Db } from "../db/client.js";
import type { CaminoDest, Project } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import { ToolError } from "../mcp/errors.js";
import { findProject } from "../mcp/queries.js";
import { setProject } from "../mcp/project.js";
import { ENV_NAME } from "../mcp/settings-registry.js";
import { WEB_ACTOR } from "../mcp/tx.js";
import { startBranchOf, startBranchProblem } from "../runner/start-branch.js";
import { GITHUB_REPO } from "../runner/repo-check.js";
import { originOf, repoOfRemote } from "./mac.js";
import { addHistory, caminoDeps, caminoRow, githubFor, saveCaminoConfig, type CaminoDeps } from "./store.js";
import type { GhApi } from "./github.js";
import { RISK_REASONS, type BranchRule, type CaminoConfig, type CaminoEnv } from "./types.js";
import { prodEnvOf, prodMigrationsFromEnv } from "./prod.js";
import { effectiveConfig } from "./config.js";
import { caminoSay } from "./words.js";

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
// Only the project's own GitHub files: workflows, dependabot, templates. Never anything of Plania's.
export const GITHUB_FILE = /^\.github\/(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;
const Rule = z.object({ on: z.boolean(), pr: z.boolean(), nodel: z.boolean(), agents: z.boolean() }).strict();
const label = z.string().min(1).max(300);

// Every kind of change, its fields checked here. Later phases add kinds to this union (commits, workflows, envs).
export const ChangeSchema = z.discriminatedUnion("kind", [
  // Plania: the camino record (branch roles, conventions, environments…), patched key by key.
  z.object({ kind: z.literal("config"), label, patch: z.record(z.string(), z.unknown()) }).strict(),
  // Plania: the publishing model and branch roles; also written to settings.release and settings.start_branch.
  z.object({ kind: z.literal("roles"), label, model: z.enum(["trunk", "integ", "tags"]), published: z.string().regex(BRANCH), integration: z.string().regex(BRANCH).nullable(), work_pattern: z.string().min(1).max(120) }).strict(),
  // Plania: the repository (picked from the account's, or a pasted link checked against GitHub) and the folder.
  z.object({ kind: z.literal("repo"), label, repo: z.string().regex(GITHUB_REPO) }).strict(),
  z.object({ kind: z.literal("folder"), label, path: z.string().min(1).max(500) }).strict(),
  // PLA-132: Plania: the project has no code yet, said on purpose (settings.local.no_code), moved here from Ajustes.
  z.object({ kind: z.literal("no_code"), label, none: z.boolean() }).strict(),
  // PLA-132: Plania: how the release step ships (settings.release.mode): the owner runs the command, or merges from
  // Plania's screen. Moved here from Ajustes.
  z.object({ kind: z.literal("release_mode"), label, mode: z.enum(["command", "merge"]) }).strict(),
  // PLA-133: Plania: the four settings that lived only in Ajustes › Avanzado. Each writes the same settings key its
  // readers use (the runner and Aceptar read start_branch, the GitHub client github.token_env, the pollers
  // release_target, release_on and vercel), so nothing reads Camino for them.
  //   start_branch      the branch Taller starts from and Aceptar merges into (never a protected one); null: default.
  //   github_key_env    the variable that holds the GitHub key, instead of gh's login or the key file; null: none.
  //   release_rule      what counts as released (on: env | branch, null: Plania decides) and the environment that
  //                     counts (target, null: prod).
  //   vercel            which Vercel project the deploy poller reads, and the variable with its key; null: none.
  z.object({ kind: z.literal("start_branch"), label, branch: z.string().regex(BRANCH).nullable() }).strict(),
  z.object({ kind: z.literal("github_key_env"), label, name: z.string().regex(ENV_NAME).nullable() }).strict(),
  z.object({ kind: z.literal("release_rule"), label, on: z.enum(["env", "branch"]).nullable(), target: z.string().regex(/^[a-z][a-z0-9_-]{0,29}$/).nullable() }).strict(),
  z
    .object({
      kind: z.literal("vercel"),
      label,
      config: z
        .object({
          project_id: z.string().min(1).max(120).regex(/^[A-Za-z0-9._-]+$/),
          team_id: z.string().min(1).max(120).regex(/^[A-Za-z0-9._-]+$/).nullable(),
          token_env: z.string().regex(ENV_NAME).nullable(),
          targets: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,29}$/), z.string().regex(/^[a-z][a-z0-9_-]{0,29}$/)).nullable(),
        })
        .strict()
        .nullable(),
    })
    .strict(),
  // GitHub: one Plania-owned ruleset per role branch (plania-<branch>), in plain words.
  z.object({ kind: z.literal("ruleset"), label, branch: z.string().regex(BRANCH), rule: Rule }).strict(),
  // GitHub: the repo's merge settings.
  z.object({ kind: z.literal("repo_merge"), label, squash: z.boolean(), promo_merge: z.boolean(), delete_on_merge: z.boolean(), suggest_update: z.boolean() }).strict(),
  // GitHub: delete a branch that nobody uses, or a ruleset (by id) that blocks merges for nothing.
  z.object({ kind: z.literal("delete_branch"), label, branch: z.string().regex(BRANCH) }).strict(),
  // GitHub (PLA-I91-2): create a branch that is missing (the working branch Taller cuts tickets from) from another one.
  z.object({ kind: z.literal("create_branch"), label, branch: z.string().regex(BRANCH), from: z.string().regex(BRANCH) }).strict(),
  z.object({ kind: z.literal("delete_ruleset"), label, id: z.number().int().positive(), name: z.string().min(1).max(200) }).strict(),
  // GitHub (PLA-I68-5): turn a workflow on or off; the screen shows what a rule loses first.
  z.object({ kind: z.literal("workflow_state"), label, id: z.number().int().positive(), name: z.string().min(1).max(200), enable: z.boolean() }).strict(),
  // GitHub (PLA-I78-5): the repo's own security settings, a direct setting (not a PR). Owner only: the screen's session.
  z.object({ kind: z.literal("security"), label, setting: z.enum(["alerts", "fixes"]), enable: z.boolean() }).strict(),
  // PR (PLA-I68-4/5): one of the project's own workflow or config files under .github/, changed only by a PR opened
  // with the owner's token on a new branch from base (so a new workflow runs on its own PR). content null deletes it.
  z.object({ kind: z.literal("file_pr"), label, path: z.string().regex(GITHUB_FILE), content: z.string().max(200_000).nullable(), base: z.string().regex(BRANCH), title: z.string().min(1).max(200), body: z.string().max(5000) }).strict(),
]);
export type Change = z.infer<typeof ChangeSchema>;
const EXTRA = {
  meanings: z.record(z.string().min(1).max(400), z.object({ text: z.string().min(1).max(240), by: z.enum(["owner", "agent"]) }).strict()),
  risks: z.record(z.string().min(1).max(400), z.object({ reason: z.enum(RISK_REASONS), note: z.string().max(300), fp: z.string().max(2000), at: z.string().max(40).optional(), by: z.literal("owner").optional() }).strict()),
  kept_flows: z.array(z.string().regex(GITHUB_FILE)).max(50),
};
export type ChangeKind = Change["kind"];

// PLA-133: kinds that only write the project's settings.
const PLANIA_SETTING_KINDS = new Set<ChangeKind>(["start_branch", "github_key_env", "release_rule", "vercel"]);

/** Where a change is applied. A ruleset on a repo whose plan has no rules is Plania's own (it enforces it). */
export const destOf = (c: Change, rulesAvailable = true): CaminoDest =>
  c.kind === "config" || c.kind === "roles" || c.kind === "repo" || c.kind === "folder" || c.kind === "no_code" || c.kind === "release_mode" || PLANIA_SETTING_KINDS.has(c.kind) ? "plania" : c.kind === "ruleset" && !rulesAvailable ? "plania" : c.kind === "file_pr" ? "pr" : "github";

const ORDER: Record<CaminoDest, number> = { plania: 0, llavero: 0, proveedor: 1, github: 2, pr: 3 };
/** The order changes are reviewed and applied in: Plania, the services, GitHub's API, then PRs; stable within each. */
export function ordered<T extends { dest: CaminoDest }>(items: T[]): T[] {
  return items.map((x, i) => [x, i] as const).sort(([a, i], [b, j]) => ORDER[a.dest] - ORDER[b.dest] || i - j).map(([x]) => x);
}

export type ApplyResult = { index: number; kind: ChangeKind; dest: CaminoDest; ok: boolean; error?: string; detail?: Record<string, unknown>; note?: string; pr?: { number: number; url: string } };

// ---- GitHub helpers
async function ghCall(api: GhApi, method: string, path: string, step: string, body?: unknown): Promise<any> {
  let r;
  try {
    r = await api.call(method, path, body);
  } catch {
    throw new ToolError("CAMINO_GITHUB_REFUSED", { step, status: null, message: "network" });
  }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => null);
  if (r.status < 200 || r.status >= 300) throw new ToolError("CAMINO_GITHUB_REFUSED", { step, status: r.status, message: String((data as any)?.message ?? "").slice(0, 300) });
  return data;
}
const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");

/** PLA-I89-3: the branch a promotion comes from (Publicar merges it into the published branch with a merge commit):
 * the integration branch in the integration model, else the release step's from when the project still has one. */
export function promotionFrom(cfg: { model: string; branches: { integration: string | null; published?: string } }, release: { from?: string } | null | undefined): string | null {
  const from = cfg.model === "integ" && cfg.branches.integration ? cfg.branches.integration : (release?.from ?? null);
  // PLA-I89-3: a release from the published branch into itself (trunk, release main → main) promotes nothing.
  return from && from !== cfg.branches.published ? from : null;
}

/** PLA-I89-3: how a pull request into a branch may merge (GitHub's allowed_merge_methods), once ticket PRs squash.
 * The branch ticket PRs go into takes only squash (one commit per ticket); the published branch keeps merge when a
 * promotion lands there (integration → published is a merge commit). null: no limit (GitHub's default, all three). */
export function mergeMethodsFor(branch: string, cfg: { model: string; branches: { published: string; integration: string | null }; merge: { squash: boolean } }, release: { from?: string } | null | undefined): string[] | null {
  if (!cfg.merge.squash) return null;
  const from = promotionFrom(cfg, release);
  if (from && branch === from) return ["squash"];
  if (branch === cfg.branches.published) return from ? ["merge", "squash"] : ["squash"];
  return null;
}

/** The body of Plania's ruleset for a branch: PR only, no delete or force-push, required checks; nobody bypasses it
 * unless the owner lets agents (then repository admins may, which is also the owner's own token).
 * PLA-I89-3: methods limits how a PR into it may merge (mergeMethodsFor); null leaves GitHub's default. */
export function rulesetBody(branch: string, rule: BranchRule, checks: string[], methods: string[] | null = null) {
  const rules: unknown[] = [];
  if (rule.pr) rules.push({ type: "pull_request", parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false, ...(methods ? { allowed_merge_methods: methods } : {}) } });
  if (rule.nodel) rules.push({ type: "deletion" }, { type: "non_fast_forward" });
  if (checks.length) rules.push({ type: "required_status_checks", parameters: { strict_required_status_checks_policy: false, required_status_checks: checks.map((context) => ({ context })) } });
  return {
    name: `plania-${branch}`.slice(0, 100),
    target: "branch",
    enforcement: "active",
    conditions: { ref_name: { include: [`refs/heads/${branch}`], exclude: [] } },
    rules,
    bypass_actors: rule.agents ? [{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" }] : [],
  };
}

async function patchConfig(db: Db, p: Project, fn: (c: CaminoConfig) => CaminoConfig) {
  const row = await caminoRow(db, p.id);
  const config = fn(row.config);
  await saveCaminoConfig(db, p.id, config);
}

async function settingsPatch(db: Db, p: Project, settings: Record<string, unknown>) {
  const cur = await readerOf(db).get("projects", { id: p.id });
  await setProject(db, { project: p.slug, version: cur!.version, settings }, { actor: WEB_ACTOR, human: true });
}

/** PLA-132: Camino's production environment is where its address and who migrates are edited; the older settings
 * other readers use (preview_url for the review's link, release.prod_migrations) follow it on every save, so the two
 * doors never disagree. An address that is not http(s) is left out rather than failing the save. */
async function mirrorProduction(db: Db, p: Project, envs: CaminoEnv[]) {
  const s = p.settings;
  const prod = prodEnvOf({ envs }, s.release ?? null);
  if (!prod) return;
  const patch: Record<string, unknown> = {};
  const url = prod.url && prod.url.length <= 300 && /^https?:\/\/\S+$/.test(prod.url) ? prod.url : null;
  if (url !== (s.preview_url ?? null)) patch.preview_url = url;
  // An environment that does not say who migrates (no database service chosen yet, as one made from the older
  // settings) never erases what the older setting says; one that says it replaces it.
  const pm = prodMigrationsFromEnv(prod);
  if (s.release && pm && pm !== s.release.prod_migrations) patch.release = { ...s.release, prod_migrations: pm };
  if (Object.keys(patch).length) await settingsPatch(db, p, patch);
}

export const ACCEPT_DAYS = 90;
export function stampAccepted(before: NonNullable<CaminoConfig["accepted"]>, next: unknown, now: Date): NonNullable<CaminoConfig["accepted"]> {
  if (!next || typeof next !== "object" || Array.isArray(next)) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "accepted" });
  const out: NonNullable<CaminoConfig["accepted"]> = {};
  for (const [id, raw] of Object.entries(next as Record<string, unknown>)) {
    if (!/^[a-z-]+:[a-z0-9-]{1,40}$/.test(id)) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "accepted", id });
    const v = raw as { reason?: unknown; fp?: unknown };
    const reason = typeof v?.reason === "string" ? v.reason.trim() : "";
    if (!reason || reason.length > 300 || typeof v.fp !== "string" || v.fp.length > 400) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "accepted", id, hint: "a reason (1-300 characters)" });
    const old = before[id];
    out[id] = old && old.reason === reason && old.fp === v.fp ? old : { reason, fp: v.fp, by: "owner", at: now.toISOString(), until: new Date(now.getTime() + ACCEPT_DAYS * 86_400_000).toISOString() };
  }
  return out;
}

type Ctx = { db: Db; p: Project; deps: CaminoDeps; api: GhApi | null; rulesAvailable: boolean };

const needGithub = (x: Ctx): { api: GhApi; repo: string } => {
  const repo = x.p.settings.github?.repo;
  if (!repo || !x.api) throw new ToolError("CAMINO_NO_GITHUB", { repo: !!repo, token: !!x.api });
  return { api: x.api, repo };
};

/** PLA-I89-3: the body of Plania's ruleset for a branch as the project stands now (after the change set's Plania
 * changes): its required checks and the merge methods its role allows. */
async function planiaRulesetBody(x: Ctx, branch: string, rule: BranchRule) {
  const fresh = await findProject(x.db, x.p.slug);
  const row = await caminoRow(x.db, x.p.id);
  const e = effectiveConfig(fresh.settings, row.config, null);
  return rulesetBody(branch, rule, row.config.required_checks?.[branch] ?? [], mergeMethodsFor(branch, e, fresh.settings.release));
}

/** PLA-I89-3: rewrites Plania's own rulesets (plania-<branch>) on the role branches, so their merge methods follow
 * the merge choice. A rule that is off or not on GitHub yet is left alone. */
async function syncRulesets(x: Ctx, api: GhApi, repo: string) {
  const fresh = await findProject(x.db, x.p.slug);
  const e = effectiveConfig(fresh.settings, (await caminoRow(x.db, x.p.id)).config, null);
  const roleBranches = [...new Set([e.branches.published, promotionFrom(e, fresh.settings.release)].filter((b): b is string => !!b))];
  const on = roleBranches.filter((b) => e.rules[b]?.on);
  if (!on.length) return;
  const list = ((await ghCall(api, "GET", `/repos/${enc(repo)}/rulesets?per_page=100`, "list")) ?? []) as { id: number; name: string }[];
  for (const b of on) {
    const mine = list.find((r) => r.name === `plania-${b}`.slice(0, 100));
    if (mine) await ghCall(api, "PUT", `/repos/${enc(repo)}/rulesets/${mine.id}`, "update", await planiaRulesetBody(x, b, e.rules[b]!));
  }
}

/** Applies one change. Returns its undo sentence (for Historial) and an optional note for the screen. */
async function applyOne(x: Ctx, c: Change): Promise<{ undo: string | null; note?: string; pr?: { number: number; url: string }; revert?: Change }> {
  const w = caminoSay();
  const { db, p } = x;
  switch (c.kind) {
    case "config": {
      const allowed = new Set(["commits", "deps", "envs", "required_checks", "rules", "merge", "meanings", "risks", "kept_flows", "accepted"]);
      const bad = Object.keys(c.patch).find((k) => !allowed.has(k));
      if (bad) throw new ToolError("CAMINO_CHANGE_INVALID", { field: bad });
      // PLA-I78-8/10: meanings, accepted risks and kept workflows have a fixed shape; a risk's date is the server's.
      for (const k of ["meanings", "risks", "kept_flows"] as const) {
        if (k in c.patch && !EXTRA[k].safeParse(c.patch[k]).success) throw new ToolError("CAMINO_CHANGE_INVALID", { field: k });
      }
      // PLA-I79-3: an accepted environment warning is the owner's (this route takes only the owner's cookie); the
      // server stamps when it was accepted and when it ends (90 days), and keeps entries it already holds as they were.
      const accepted = (c.patch as CaminoConfig).accepted !== undefined ? stampAccepted((await caminoRow(db, p.id)).config.accepted ?? {}, (c.patch as CaminoConfig).accepted, x.deps.now()) : undefined;
      const nowIso = x.deps.now().toISOString();
      await patchConfig(db, p, (cfg) => {
        const patch = { ...(c.patch as CaminoConfig), ...(accepted !== undefined ? { accepted } : {}) };
        if (patch.risks) {
          const was = cfg.risks ?? {};
          patch.risks = Object.fromEntries(Object.entries(patch.risks).map(([id, r]) => [id, { ...r, by: "owner" as const, at: was[id] && was[id]!.fp === r.fp && was[id]!.reason === r.reason ? was[id]!.at : nowIso }]));
        }
        return { ...cfg, ...patch };
      });
      if (Array.isArray(c.patch.envs)) await mirrorProduction(db, p, c.patch.envs as CaminoEnv[]);
      return { undo: w.undoConfig };
    }
    case "roles": {
      if (c.model === "integ" && (!c.integration || c.integration === c.published)) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "integration" });
      await patchConfig(db, p, (cfg) => ({ ...cfg, model: c.model, branches: { published: c.published, integration: c.model === "integ" ? c.integration : null, work_pattern: c.work_pattern } }));
      // Taller and Publicar read these: the release step goes integration → published, and Taller starts from the
      // integration branch (never a protected one: then the start branch stays as it was, and the note says so).
      const s = p.settings;
      const patch: Record<string, unknown> = {};
      let note: string | undefined;
      if (c.model === "integ" && c.integration) {
        patch.release = { ...(s.release ?? { env: "prod" }), from: c.integration, into: c.published };
        if (startBranchProblem(c.integration) === null) patch.start_branch = c.integration;
        else note = w.startStays;
      } else if (s.release) {
        patch.release = { ...s.release, into: c.published };
        note = w.trunkNote;
      }
      if (Object.keys(patch).length) await settingsPatch(db, p, patch);
      return { undo: w.undoRoles, note };
    }
    case "repo": {
      if (x.api) await ghCall(x.api, "GET", `/repos/${enc(c.repo)}`, "repo");
      // PLA-132: a project that said it had no code has code once it has a repository.
      await settingsPatch(db, p, { github: { ...(p.settings.github ?? {}), repo: c.repo }, ...(p.settings.local?.no_code ? { local: null } : {}) });
      return { undo: w.undoRepo(p.settings.github?.repo ?? null) };
    }
    case "folder": {
      const repo = p.settings.github?.repo ?? null;
      const origin = repoOfRemote(originOf(c.path));
      if (!origin) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "path", reason: "not_a_clone" });
      if (repo && origin.toLowerCase() !== repo.toLowerCase()) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "path", reason: "other_repo", origin });
      await settingsPatch(db, p, { local: { repo_path: c.path } });
      return { undo: w.undoFolder(p.settings.local?.repo_path ?? null) };
    }
    case "no_code": {
      // Like Ajustes did (src/api/project-settings.ts setCodeLocation): no code drops the folder and the repository,
      // keeping only the GitHub key's variable name. Saying it has code again clears the flag; the repo and folder
      // changes then say where.
      const tokenEnv = p.settings.github?.token_env;
      if (c.none) await settingsPatch(db, p, { local: { no_code: true }, github: tokenEnv ? { token_env: tokenEnv } : null });
      else if (p.settings.local?.no_code) await settingsPatch(db, p, { local: null });
      return { undo: c.none ? w.undoNoCode : w.undoHasCode };
    }
    case "release_mode": {
      const release = p.settings.release;
      if (!release) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "mode", reason: "no_release" });
      await settingsPatch(db, p, { release: { ...release, mode: c.mode } });
      return { undo: w.undoMode(release.mode ?? "command") };
    }
    case "start_branch": {
      // null puts the default back.
      const problem = c.branch === null ? null : startBranchProblem(c.branch);
      if (problem) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "branch", reason: problem.startsWith("never") ? "protected_branch" : "branch_name" });
      const prev = startBranchOf(p.settings);
      await settingsPatch(db, p, { start_branch: c.branch });
      return { undo: w.undoStart(prev) };
    }
    case "github_key_env": {
      // As Avanzado did: the variable sits beside the repository; a project with no code keeps only the variable.
      const prev = p.settings.github?.token_env ?? null;
      const { token_env: _old, ...rest } = p.settings.github ?? ({} as { repo?: string; token_env?: string });
      const github = c.name ? { ...rest, token_env: c.name } : rest;
      await settingsPatch(db, p, { github: Object.keys(github).length ? github : null });
      return { undo: w.undoKeyEnv(prev) };
    }
    case "release_rule": {
      await settingsPatch(db, p, { release_on: c.on, release_target: c.target });
      return { undo: w.undoPublished };
    }
    case "vercel": {
      const had = !!p.settings.vercel;
      if (!c.config) {
        if (had) await settingsPatch(db, p, { vercel: null });
        return { undo: w.undoVercel(had) };
      }
      // Optional fields left empty are left out, as the poller reads them (token_env defaults to VERCEL_TOKEN).
      const { project_id, team_id, token_env, targets } = c.config;
      await settingsPatch(db, p, { vercel: { project_id, ...(team_id ? { team_id } : {}), ...(token_env ? { token_env } : {}), ...(targets && Object.keys(targets).length ? { targets } : {}) } });
      return { undo: w.undoVercel(had) };
    }
    case "ruleset": {
      await patchConfig(db, p, (cfg) => ({ ...cfg, rules: { ...(cfg.rules ?? {}), [c.branch]: c.rule } }));
      if (!x.rulesAvailable) return { undo: w.undoRule(c.branch), note: w.planiaEnforces };
      const { api, repo } = needGithub(x);
      const list = ((await ghCall(api, "GET", `/repos/${enc(repo)}/rulesets?per_page=100`, "list")) ?? []) as { id: number; name: string }[];
      const name = `plania-${c.branch}`.slice(0, 100);
      const mine = list.find((r) => r.name === name);
      if (!c.rule.on) {
        if (mine) await ghCall(api, "DELETE", `/repos/${enc(repo)}/rulesets/${mine.id}`, "delete");
        return { undo: w.undoRuleOff(c.branch) };
      }
      const body = await planiaRulesetBody(x, c.branch, c.rule);
      if (mine) await ghCall(api, "PUT", `/repos/${enc(repo)}/rulesets/${mine.id}`, "update", body);
      else await ghCall(api, "POST", `/repos/${enc(repo)}/rulesets`, "create", body);
      return { undo: w.undoRule(c.branch) };
    }
    case "repo_merge": {
      const { api, repo } = needGithub(x);
      // Ticket PRs squash; a promotion (integration → published) keeps a merge commit, so both stay allowed then.
      // PLA-I89-3: with squash on, rebase (one commit per commit) is off and the squash commit is the PR's title and
      // body, so «un solo commit con el título de la propuesta» is what GitHub does. A project with no promotion
      // (trunk, no release step) allows only squash. Which branch takes which method is the rulesets' job (below).
      const fresh = await findProject(db, p.slug);
      const promo = !!promotionFrom(effectiveConfig(fresh.settings, (await caminoRow(db, p.id)).config, null), fresh.settings.release);
      await ghCall(api, "PATCH", `/repos/${enc(repo)}`, "merge", {
        allow_squash_merge: true,
        allow_merge_commit: !c.squash || (c.promo_merge && promo),
        allow_rebase_merge: !c.squash,
        ...(c.squash ? { squash_merge_commit_title: "PR_TITLE", squash_merge_commit_message: "PR_BODY" } : {}),
        delete_branch_on_merge: c.delete_on_merge,
        allow_update_branch: c.suggest_update,
      });
      await patchConfig(db, p, (cfg) => ({ ...cfg, merge: { squash: c.squash, promo_merge: c.promo_merge, delete_on_merge: c.delete_on_merge, suggest_update: c.suggest_update } }));
      // PLA-I89-3: Plania's rulesets on the role branches follow the new squash choice (their allowed merge methods).
      if (x.rulesAvailable) await syncRulesets(x, api, repo);
      return { undo: w.undoMerge };
    }
    case "delete_branch": {
      const row = await caminoRow(db, p.id);
      const roles = [row.config.branches?.published, row.config.branches?.integration, p.settings.release?.from, p.settings.release?.into, p.settings.start_branch, "main", "master"].filter(Boolean);
      if (roles.includes(c.branch)) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "branch", reason: "role_branch" });
      const { api, repo } = needGithub(x);
      await ghCall(api, "DELETE", `/repos/${enc(repo)}/git/refs/heads/${enc(c.branch)}`, "delete_branch");
      return { undo: w.undoBranch(c.branch) };
    }
    case "create_branch": {
      const { api, repo } = needGithub(x);
      const R = `/repos/${enc(repo)}`;
      const ref = await ghCall(api, "GET", `${R}/git/ref/heads/${enc(c.from)}`, "create_branch_from");
      await ghCall(api, "POST", `${R}/git/refs`, "create_branch", { ref: `refs/heads/${c.branch}`, sha: ref?.object?.sha });
      return { undo: w.undoCreateBranch(c.branch) };
    }
    case "file_pr": {
      const { api, repo } = needGithub(x);
      // A workflow is checked with actionlint before anything is created: its errors block the proposal.
      if (c.content !== null && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(c.path)) {
        const lint = await x.deps.actionlint(c.path, c.content);
        if (lint.available && lint.errors.length) throw new ToolError("CAMINO_ACTIONLINT", { errors: lint.errors.slice(0, 5) });
      }
      const R = `/repos/${enc(repo)}`;
      // PLA-I70-4: a base branch that does not exist is named, not left as a bare 404.
      const ref = await ghCall(api, "GET", `${R}/git/ref/heads/${enc(c.base)}`, "base").catch((e) => {
        if (e instanceof ToolError && (e.detail as { status?: number }).status === 404) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "base", reason: "missing_base", branch: c.base });
        throw e;
      });
      const branch = `camino/${c.path.replace(/^\.github\//, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40)}-${x.deps.now().getTime().toString(36)}`;
      await ghCall(api, "POST", `${R}/git/refs`, "branch", { ref: `refs/heads/${branch}`, sha: ref.object.sha });
      let sha: string | undefined;
      try {
        sha = (await ghCall(api, "GET", `${R}/contents/${enc(c.path)}?ref=${encodeURIComponent(c.base)}`, "read"))?.sha;
      } catch (e) {
        if (!(e instanceof ToolError && (e.detail as { status?: number }).status === 404)) throw e;
      }
      if (c.content === null) {
        if (!sha) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "path", reason: "missing_file" });
        await ghCall(api, "DELETE", `${R}/contents/${enc(c.path)}`, "delete_file", { message: c.title, sha, branch });
      } else {
        await ghCall(api, "PUT", `${R}/contents/${enc(c.path)}`, "write_file", { message: c.title, content: Buffer.from(c.content, "utf8").toString("base64"), branch, ...(sha ? { sha } : {}) });
      }
      const pr = await ghCall(api, "POST", `${R}/pulls`, "pull", { title: c.title, head: branch, base: c.base, body: c.body });
      return { undo: w.undoPr(pr.number), note: pr.html_url, pr: { number: pr.number, url: pr.html_url } };
    }
    case "workflow_state": {
      const { api, repo } = needGithub(x);
      await ghCall(api, "PUT", `/repos/${enc(repo)}/actions/workflows/${c.id}/${c.enable ? "enable" : "disable"}`, c.enable ? "enable" : "disable");
      return { undo: c.enable ? w.undoWfOn(c.name) : w.undoWfOff(c.name) };
    }
    case "security": {
      const { api, repo } = needGithub(x);
      const R = `/repos/${enc(repo)}`;
      // GitHub only turns security updates on while alerts are on: say so instead of a bare 422.
      if (c.setting === "fixes" && c.enable) {
        const a = await api.call("GET", `${R}/vulnerability-alerts`).catch(() => null);
        if (a && a.status !== 204) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "setting", reason: "alerts_off" });
      }
      await ghCall(api, c.enable ? "PUT" : "DELETE", `${R}/${c.setting === "alerts" ? "vulnerability-alerts" : "automated-security-fixes"}`, `security_${c.setting}`);
      return { undo: w.undoSecurity(c.setting, c.enable), revert: { kind: "security" as const, label: w.securityLabel(c.setting, !c.enable), setting: c.setting, enable: !c.enable } };
    }
    case "delete_ruleset": {
      const { api, repo } = needGithub(x);
      await ghCall(api, "DELETE", `/repos/${enc(repo)}/rulesets/${c.id}`, "delete_ruleset");
      return { undo: w.undoRuleset(c.name) };
    }
  }
}

/** Applies a change set in order; stops at the first failure. version: the camino version the screen read. */
export async function applyChanges(db: Db, slug: string, input: { version: number; changes: Change[] }, deps: CaminoDeps = caminoDeps) {
  const p = await findProject(db, slug);
  const row = await caminoRow(db, p.id);
  if (row.version !== input.version) throw new ToolError("STALE_VERSION", { current_version: row.version });
  const gh = row.discovery?.github;
  const rulesAvailable = !gh || !gh.ok || gh.rules.available;
  const items = ordered(input.changes.map((c, index) => ({ c, index, dest: destOf(c, rulesAvailable) })));
  const results: ApplyResult[] = [];
  const api = items.some((i) => i.dest === "github" || i.dest === "pr" || i.c.kind === "repo") ? await githubFor(p, deps) : null;
  let stopped: ApplyResult | null = null;
  for (const it of items) {
    if (stopped) break;
    const fresh = await findProject(db, slug);
    try {
      const out = await applyOne({ db, p: fresh, deps, api, rulesAvailable }, it.c);
      await addHistory(db, p.id, { who: "owner", label: it.c.label, dest: it.dest, undo: out.undo, detail: { kind: it.c.kind, ...(out.pr ? { pr: out.pr } : {}), ...(out.revert ? { revert: out.revert } : {}) } });
      results.push({ index: it.index, kind: it.c.kind, dest: it.dest, ok: true, ...(out.note ? { note: out.note } : {}), ...(out.pr ? { pr: out.pr } : {}) });
    } catch (e) {
      const err = e instanceof ToolError ? { error: e.code, detail: e.detail } : { error: "CAMINO_GITHUB_REFUSED", detail: { message: e instanceof Error ? e.message.slice(0, 200) : "" } };
      stopped = { index: it.index, kind: it.c.kind, dest: it.dest, ok: false, ...err };
      results.push(stopped);
    }
  }
  return { results, stopped, applied: results.filter((r) => r.ok).length, skipped: items.length - results.length };
}

/** PLA-I68-5: the commit each action tag points at (owner/repo[/path]@tag → sha), to pin actions. Unknown ones are left out. */
export async function resolvePins(p: Project, uses: string[], deps: CaminoDeps = caminoDeps): Promise<Record<string, string>> {
  const api = await githubFor(p, deps);
  if (!api) throw new ToolError("CAMINO_NO_GITHUB", { repo: !!p.settings.github?.repo, token: false });
  const out: Record<string, string> = {};
  for (const u of uses.slice(0, 40)) {
    const [path, tag] = u.split("@") as [string, string];
    const [owner, name] = path.split("/");
    try {
      const r = await api.call("GET", `/repos/${owner}/${name}/commits/${encodeURIComponent(tag)}`);
      const sha = r.status === 200 ? ((await r.json()) as { sha?: string }).sha : null;
      if (sha && /^[0-9a-f]{40}$/.test(sha)) out[u] = sha;
    } catch {
      // left out: the screen says it could not be pinned
    }
  }
  return out;
}

/** PLA-I68-5: re-runs a run's failed jobs, and says so in Historial. */
export async function rerunFailed(db: Db, p: Project, runId: number, deps: CaminoDeps = caminoDeps) {
  const api = await githubFor(p, deps);
  const repo = p.settings.github?.repo;
  if (!api || !repo) throw new ToolError("CAMINO_NO_GITHUB", { repo: !!repo, token: !!api });
  await ghCall(api, "POST", `/repos/${enc(repo)}/actions/runs/${runId}/rerun-failed-jobs`, "rerun");
  const row = await caminoRow(db, p.id);
  const run = row.discovery?.github.ok ? row.discovery.github.runs.find((r) => r.id === runId) : undefined;
  await addHistory(db, p.id, { who: "owner", label: caminoSay().rerun(run?.name ?? String(runId)), dest: "github" });
  return { rerun: true };
}
