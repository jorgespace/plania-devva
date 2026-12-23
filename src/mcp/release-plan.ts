import type { Db } from "../db/client.js";
import { deployHostSight, releasesByBranch, type DeployHost } from "../jobs/deploy-truth.js";
import { frozen, prodEnvOf, prodMigrationsFromEnv } from "../camino/prod.js";
import type { Discovery } from "../camino/types.js";
import { PROD_MIGRATIONS, type ProdMigrations, type Project, type ReleaseSettings, type Task } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { openHumanActions } from "./blockers.js";
import { ToolError } from "./errors.js";
import { type Q } from "./tx.js";
import { ST } from "../state/status.js";

// 2.10 (item 2, phase one): the release is computed, never typed. A project with settings.release
// {from, into, env} (sandbox → main, deployed to prod) has one step only the owner takes: fast-forward
// `into` to `from`. releasePlan says what that step ships: the heads, how many commits `from` is
// ahead (the GitHub poller's compare, cached in poll_state by the pair of heads), the merged
// tickets not yet released, the migrations they reserved that env does not run yet, the human
// actions that must happen first, the checks still open, and the command. Agents never merge `into`.

// behind_by and status come from GitHub's compare of into...from (PLA-I41-7); caches written before
// that ticket lack them.
export type ReleaseCompare = {
  key: string;
  from_head: string;
  into_head: string;
  ahead: number;
  behind_by?: number;
  status?: "ahead" | "behind" | "identical" | "diverged";
  contains: boolean;
  commits: string[];
  shipped_at?: string;
  // PLA-82 (F-32): migration files the release adds (absent in compares cached before it).
  migration_files?: string[];
  // PLA-272: the commits ahead grouped into changes (one per merged PR, or one per commit that came without a PR),
  // from the same compare response. Absent in compares cached before it; the poller compares again once to fill it.
  changes?: CompareChange[];
};

export type CompareChange = { pr: number | null; title: string; commits: string[] };
type CompareCommit = { sha: string; commit?: { message?: string }; parents?: { sha: string }[] };

const PR_MERGE = /^Merge pull request #(\d+) from \S+/;
const PR_SQUASH = /\s*\(#(\d+)\)\s*$/;

/** PLA-272: what a release really ships, as changes the owner can read. GitHub's compare lists the commits ahead
 * (oldest first) with their messages and parents. A PR merge commit claims the commits only its second parent
 * brings; a squash or a single commit titled «… (#N)» is PR N; any other commit is its own change. Merge commits that
 * are not a PR («Merge branch …») bring no change of their own. */
export function compareChanges(commits: CompareCommit[]): CompareChange[] {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const order = new Map(commits.map((c, i) => [c.sha, i]));
  const reach = (from: string[]): Set<string> => {
    const seen = new Set<string>();
    const todo = from.filter((x) => bySha.has(x));
    while (todo.length) {
      const sha = todo.pop()!;
      if (seen.has(sha)) continue;
      seen.add(sha);
      for (const p of bySha.get(sha)?.parents ?? []) if (bySha.has(p.sha) && !seen.has(p.sha)) todo.push(p.sha);
    }
    return seen;
  };
  const lines = (c: CompareCommit) => (c.commit?.message ?? "").split("\n").map((l) => l.trim());
  const owner = new Map<string, number>(); // sha -> index into out
  const out: (CompareChange & { full: string[] })[] = [];
  for (const c of commits) {
    const parents = (c.parents ?? []).map((p) => p.sha);
    const [subject = "", ...body] = lines(c);
    const m = parents.length >= 2 ? PR_MERGE.exec(subject) : null;
    if (!m) continue;
    const mine = reach(parents.slice(1));
    for (const x of reach(parents.slice(0, 1))) mine.delete(x);
    const i = out.push({ pr: Number(m[1]), title: body.find((l) => l) ?? subject, commits: [], full: [] }) - 1;
    for (const sha of [...mine, c.sha]) if (!owner.has(sha)) owner.set(sha, i);
  }
  for (const c of commits) {
    if (owner.has(c.sha) || (c.parents ?? []).length >= 2) continue;
    const subject = lines(c)[0] || c.sha.slice(0, 7);
    const sq = PR_SQUASH.exec(subject);
    const pr = sq ? Number(sq[1]) : null;
    const same = pr === null ? -1 : out.findIndex((x) => x.pr === pr);
    const i = same >= 0 ? same : out.push({ pr, title: sq ? subject.slice(0, sq.index) : subject, commits: [], full: [] }) - 1;
    owner.set(c.sha, i);
  }
  for (const c of commits) {
    const i = owner.get(c.sha);
    if (i !== undefined) out[i]!.full.push(c.sha);
  }
  // In the order their first commit arrived.
  const first = (x: { full: string[] }) => Math.min(...x.full.map((sha) => order.get(sha)!));
  return out
    .filter((x) => x.full.length)
    .sort((a, b) => first(a) - first(b))
    .slice(0, 100)
    .map((x) => ({ pr: x.pr, title: x.title.slice(0, 200), commits: x.full.map((sha) => sha.slice(0, 7)) }));
}

/** PLA-82 (F-32): files a compare adds under a migrations folder (drizzle, prisma, knex…); meta and snapshots apart. */
export function migrationFiles(files: { filename: string; status: string }[]): string[] {
  return files
    .filter((f) => f.status === "added" && /(^|\/)(migrations?|drizzle)\/.+\.(sql|ts|js|mjs|cjs)$/i.test(f.filename) && !/(^|\/)(meta|snapshots?)\//i.test(f.filename))
    .map((f) => f.filename)
    .slice(0, 50);
}

export type ReleasePlan = {
  from: { branch: string; head_sha: string | null };
  into: { branch: string; head_sha: string | null };
  env: string;
  // null until the poller compared these heads.
  ahead: number | null;
  shipped: boolean;
  commits: string[];
  tickets: { key: string; title: string; status: string; pr_url: string | null }[];
  migrations: string[];
  // PLA-82 (F-32): the migration files the release adds (from GitHub's compare), whether or not a number was reserved.
  migration_files: string[];
  before: { blocker_id: string; key: string; text: string }[];
  open_checks: number;
  command: string;
  // PLA-I89-3: how the command ships it: push (fast-forward `into` and push it) or pr (a pull request merged with a
  // merge commit, because `into` takes changes only by pull request and the owner cannot skip that rule).
  command_route: "push" | "pr";
  // PLA-I89-3: GitHub's rule on `into`, from Camino's last read (null: no active ruleset there requires a pull
  // request, or GitHub was not read). owner_bypass is current_user_can_bypass for the owner's token (unknown in reads
  // made before it was kept).
  into_rule: IntoRule | null;
  // 2.13: how the owner ships it (settings.release.mode), the merge he already made from the screen for
  // this from head (the poller has not seen it land yet), and whether Lanzar may run now.
  mode: "command" | "merge";
  merged: { sha: string; pr_url: string; at: string } | null;
  // PLA-345: a step merged into `from` after the last release from the head Plania still holds for it: that head is
  // old (the poller has not read the merge yet), so nothing about it says this release is done.
  from_stale: boolean;
  ship: { ready: boolean; reason: ShipBlock | null };
  // PLA-I68-1: who migrates production (settings.release.prod_migrations, else Camino's production environment).
  prod_migrations: ProdMigrations | null;
  // PLA-I68-6: Camino's production environment, as Publicar uses it (null when Camino names none).
  // PLA-158 (F-25): db_missing says the environment has a database whose service nobody picked, the one field that
  // keeps «who migrates» unanswered (prodMigrationsFromEnv), so the screen can name it.
  prod_env: { id: string; name: string; sql_review: boolean; approve_destructive: boolean; backup: string | null; health: { url: string | null; pages: string[] }; freeze: boolean; db_missing?: "provider" | null } | null;
  // PLA-I78-6: open critical and high security alerts on the repo, from Camino's last read (null: none, off or unread).
  // They make Publicar warn and ask; they never block the release.
  alerts: { critical: number; high: number; url: string } | null;
  // PLA-I82-29 (guided test 4): the project releases by branch (nothing deploys, src/jobs/deploy-truth.ts): Publicar
  // updates the published branch and no production database is copied or migrated by a deploy.
  by_branch: boolean;
  // PLA-I92-8: the host that deploys production (Despliegue's rule, src/jobs/deploy-truth.ts deployHostFrom); null when
  // nothing does. Publicar says the host will deploy it and watches production reach the merge commit.
  // PLA-I92-8 (review): only a host Plania can read (deployHostSight); one it cannot read is deploy_host_unread, and the
  // project releases by branch, so the sheet never promises to watch a deploy it cannot see.
  deploy_host: DeployHost | null;
  deploy_host_unread: DeployHost | null;
  // PLA-272: every change ahead (merged PRs, and commits that came without one); null while the cached compare predates
  // it. ticket: the Plania task whose PR it is (a shipping ticket, its initiative, or another task), null when none
  // is: Plania never reviewed it. listed: the tickets above already say it. The screen counts the tickets plus the
  // changes not listed, and marks those with no ticket as not reviewed here.
  changes: { pr: number | null; title: string; commits: string[]; ticket: string | null; listed: boolean }[] | null;
};

/** PLA-I68-1: the release adds migrations (reserved numbers or files in the compare) and the project names nobody to
 * migrate production. The local test copy Plania migrates is never production. */
export const prodMigrationUnhandled = (r: Pick<ReleaseSettings, "prod_migrations">, migrations: string[], files: string[]): boolean =>
  (migrations.length > 0 || files.length > 0) && !r.prod_migrations;

// Why Lanzar is off: command mode, nothing ahead, no GitHub data to know, a before-step or a check
// still open, already merged, or (PLA-I68-1) the release adds migrations and nobody is named to migrate production.
// PLA-I68-6: or the production environment's freeze window is on.
export type ShipBlock = "mode_command" | "no_repo" | "no_github_data" | "nothing_to_ship" | "before_steps" | "open_checks" | "merged" | "freeze" | "prod_migration_unhandled";

const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/;
const ENV = /^[a-z][a-z0-9_-]{0,29}$/;

/** set_project settings.release: {from, into, env}, two different branch names and an env. */
export function checkReleaseSettings(v: unknown): ReleaseSettings {
  const bad = (hint: string) => new ToolError("INVALID_FILTER", { field: "settings.release", hint });
  if (!v || typeof v !== "object" || Array.isArray(v)) throw bad('{from: "sandbox", into: "main", env: "prod"}');
  const { from, into, env, mode, prod_migrations, ...rest } = v as Record<string, unknown>;
  if (Object.keys(rest).length) throw bad(`unknown keys: ${Object.keys(rest).join(", ")}`);
  if (typeof from !== "string" || !BRANCH.test(from)) throw bad("from is a branch name, e.g. sandbox");
  if (typeof into !== "string" || !BRANCH.test(into)) throw bad("into is a branch name, e.g. main");
  if (from === into) throw bad("from and into are different branches");
  if (typeof env !== "string" || !ENV.test(env)) throw bad("env is lowercase, e.g. prod");
  if (mode !== undefined && mode !== "command" && mode !== "merge") throw bad('mode is "command" (default) or "merge"');
  if (prod_migrations !== undefined && prod_migrations !== null && !PROD_MIGRATIONS.includes(prod_migrations as ProdMigrations)) throw bad('prod_migrations is "deploy", "owner" or "none"');
  return { from, into, env, ...(mode === "merge" ? { mode } : {}), ...(prod_migrations ? { prod_migrations: prod_migrations as ProdMigrations } : {}) };
}

export const releaseCommand = (r: ReleaseSettings) => `git fetch origin && git checkout ${r.into} && git merge --ff-only origin/${r.from} && git push origin ${r.into}`;

/** PLA-I89-3: the release as a pull request (from → into, merged with a merge commit), for a branch that takes no
 * direct push. The same route Lanzar takes (release-ship.ts), run by the owner. */
export const releasePrCommand = (r: ReleaseSettings, repo: string | null) => {
  const R = repo ? ` --repo ${repo}` : "";
  return `gh pr create${R} --base ${r.into} --head ${r.from} --title "Publicar ${r.from} → ${r.into}" --body "" && gh pr merge ${r.from}${R} --merge`;
};

export type OwnerBypass = "always" | "pull_requests_only" | "never" | "exempt" | "unknown";
export type IntoRule = { requires_pr: true; owner_bypass: OwnerBypass; rulesets: string[] };

/** PLA-I89-3: whether a branch takes changes only by pull request (an active ruleset with a pull_request rule covers
 * it), and whether the owner may skip that. Several rulesets: the strictest answer wins (never, then
 * pull_requests_only). A read made before current_user_can_bypass was kept: no bypass actors is never (nobody may skip
 * a ruleset with none), any is unknown. */
export function intoRuleOf(d: Discovery | null | undefined, branch: string): IntoRule | null {
  const g = d?.github.ok ? d.github : null;
  if (!g || !g.rules.available) return null;
  const covers = (bs: string[]) => bs.some((b) => b === branch || b === "~ALL" || (b === "~DEFAULT_BRANCH" && g.repo.default_branch === branch));
  const hits = g.rules.list.filter((x) => x.enforcement === "active" && x.target === "branch" && covers(x.branches) && (x.rule_types ?? []).includes("pull_request"));
  if (!hits.length) return null;
  const each = hits.map((x): OwnerBypass => {
    const v = x.can_bypass;
    if (v === "always" || v === "pull_requests_only" || v === "never" || v === "exempt") return v;
    return x.bypass === 0 ? "never" : "unknown";
  });
  const order: OwnerBypass[] = ["never", "pull_requests_only", "unknown", "always", "exempt"];
  const owner_bypass = order.find((o) => each.includes(o))!;
  return { requires_pr: true, owner_bypass, rulesets: hits.map((x) => x.name) };
}

/** PLA-I89-3: a direct push to `into` is refused for the owner: it takes pull requests only and they cannot skip it
 * (or Plania cannot tell they can). */
export const pushBlocked = (rule: IntoRule | null): boolean => !!rule && rule.owner_bypass !== "always" && rule.owner_bypass !== "exempt";
export const compareKey = (fromHead: string, intoHead: string) => `${fromHead}...${intoHead}`;

// A human action elsewhere in the project that says it comes before the release: tagged
// before_release, or naming the step in its text ("antes de mergear sandbox → main").
function beforeRelease(spec: Record<string, unknown>, r: ReleaseSettings): boolean {
  if (spec.before_release === true) return true;
  const text = String(spec.text ?? "").toLowerCase();
  const step = new RegExp(`\\b${r.from.toLowerCase().replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\s*(?:→|->|a|to|into)\\s*${r.into.toLowerCase().replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\b`);
  return step.test(text) && /\b(antes de|before)\b/.test(text);
}

export async function releaseCompareOf(db: Q, projectId: string): Promise<ReleaseCompare | null> {
  const row = await readerOf(db).get("pollState", { projectId, source: "github" });
  return (row?.cursor.release as ReleaseCompare | undefined) ?? null;
}

/** The release step of a project, or null when it has no settings.release. */
export async function releasePlan(db: Q, p: Project): Promise<ReleasePlan | null> {
  const r = p.settings.release;
  if (!r) return null;
  const store = readerOf(db);
  const heads = await store.find("branches", { projectId: p.id, name: [r.from, r.into], deletedAt: null });
  const fromHead = heads.find((b) => b.name === r.from)?.headSha ?? null;
  const intoHead = heads.find((b) => b.name === r.into)?.headSha ?? null;
  const cached = await releaseCompareOf(db, p.id);
  const fresh = fromHead && intoHead && cached?.key === compareKey(fromHead, intoHead) ? cached : null;
  const same = !!fromHead && fromHead === intoHead;
  const ahead = same ? 0 : (fresh?.ahead ?? null);
  const shipped = same || !!fresh?.contains;

  // Merged (and In review with a merged PR) not yet Released; a PR merged straight into `into` is not part of it.
  const all = await store.find("tasks", { projectId: p.id, kind: "ticket", status: ["Merged", "In review"] }, { orderBy: [{ column: "key" }] });
  const prs = all.length ? await store.find("pullRequests", { taskId: all.map((t) => t.id) }) : [];
  const prOf = (id: string) => prs.filter((pr) => pr.taskId === id).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  const shipping = all.filter((t) => {
    const pr = prOf(t.id);
    if (t.status === "In review" && pr?.state !== "merged") return false;
    return !pr || pr.baseBranch === r.from;
  });
  const ids = shipping.map((t) => t.id);

  const env = await store.get("envStates", { projectId: p.id, env: r.env });
  const applied = env?.migrations ?? [];
  const reserved = ids.length ? await store.find("sequenceReservations", { projectId: p.id, name: "migration", taskId: ids }, { orderBy: [{ column: "value" }] }) : [];
  const width = (await store.get("sequences", { projectId: p.id, name: "migration" }))?.width ?? 4;
  const migrations = reserved
    .map((m) => String(m.value).padStart(width, "0"))
    .filter((tag) => (applied.length ? !applied.some((a) => a === tag || a.startsWith(`${tag}_`)) : !(env?.migrationsApplied != null && Number(tag) <= env.migrationsApplied)));

  // Before-steps: open human actions on the shipping tickets, and elsewhere in the project those tagged before_release.
  // The same open human actions the inbox lists, oldest first.
  const open = await openHumanActions(db, p.id);
  const before = open
    .filter((o) => ids.includes(o.t.id) || beforeRelease(o.b.spec, r))
    .map((o) => ({ blocker_id: o.b.id, key: o.t.key, text: String(o.b.spec.text ?? "") }));

  const open_checks = ids.length ? await store.count("checks", { taskId: ids, done: false, waivedAt: null, waitingPhotosAt: null }) : 0;

  // PLA-I68-6: Camino's production environment: who migrates it, its freeze window, its SQL review and approval.
  const cam = await store.get("camino", { projectId: p.id });
  // PLA-I78-6: open critical and high security alerts on the repo, from Despliegue's last read.
  const secOpen = cam?.discovery?.github.ok ? cam.discovery.github.security?.open : null;
  const alerts = secOpen && secOpen.critical + secOpen.high > 0 ? { critical: secOpen.critical, high: secOpen.high, url: secOpen.url } : null;
  const prodEnv = prodEnvOf(cam?.config ?? {}, r);
  // PLA-132: once the owner has saved Camino's environments, its production environment is the one place that says
  // who migrates; the older settings.release.prod_migrations only answers while Camino has said nothing.
  const prodMig = (cam?.config?.envs ? prodMigrationsFromEnv(prodEnv) : null) ?? r.prod_migrations ?? null;
  const mode = r.mode ?? "command";
  const mergedEv = fromHead ? await mergedFromScreen(db, p.id, fromHead) : null;
  // PLA-345: between a merge into `from` made from the screen and the poller's next read, `from` still shows the head
  // the last release shipped. A step merged after that release proves the head is old: unknown, never "already merged".
  const from_stale = !!mergedEv && shipping.some((t) => t.status === ST.merged && !!t.statusChangedAt && t.statusChangedAt.getTime() > Date.parse(mergedEv.at));
  const merged = from_stale ? null : mergedEv;
  const pending = !shipped && (ahead ?? 0) > 0 && shipping.length > 0;
  const migration_files = shipped ? [] : (fresh?.migration_files ?? []);
  const reason: ShipBlock | null =
    mode !== "merge" ? "mode_command"
    : !p.settings.github?.repo ? "no_repo"
    : merged ? "merged"
    : from_stale ? "no_github_data"
    // PLA-03: no compare for these heads (no token, a failed call) is unknown, not "nothing ahead".
    : !shipped && ahead === null ? "no_github_data"
    : !pending ? "nothing_to_ship"
    : before.length ? "before_steps"
    : open_checks ? "open_checks"
    : frozen(prodEnv, new Date()) ? "freeze"
    : prodMigrationUnhandled({ prod_migrations: prodMig ?? undefined }, migrations, migration_files) ? "prod_migration_unhandled"
    : null;

  const changes = shipped ? [] : fresh?.changes ? await changesOf(db, p, fresh.changes, shipping, prOf) : null;
  const into_rule = intoRuleOf(cam?.discovery, r.into);
  const command_route = pushBlocked(into_rule) ? "pr" : "push";
  // PLA-I92-8 (review): the host that deploys production, and whether Plania can read it (the same rule as releasesByBranch).
  const sight = await deployHostSight(db as Db, p);

  return {
    from: { branch: r.from, head_sha: fromHead },
    into: { branch: r.into, head_sha: intoHead },
    env: r.env,
    ahead,
    shipped,
    commits: fresh?.commits ?? [],
    tickets: shipping.map((t) => ({ key: t.key, title: t.title, status: t.status, pr_url: t.prUrl ?? prOf(t.id)?.url ?? null })),
    migrations,
    migration_files,
    before,
    open_checks,
    command: command_route === "pr" ? releasePrCommand(r, p.settings.github?.repo ?? null) : releaseCommand(r),
    command_route,
    into_rule,
    mode,
    merged,
    from_stale,
    ship: { ready: reason === null, reason },
    prod_migrations: prodMig ?? null,
    prod_env: prodEnv
      ? { id: prodEnv.id, name: prodEnv.name, sql_review: !!prodEnv.database?.sql_review, approve_destructive: !!prodEnv.database?.approve_destructive, backup: prodEnv.database?.backup ?? null, health: prodEnv.health, freeze: prodEnv.freeze, db_missing: prodEnv.database && !prodEnv.database.provider ? "provider" : null }
      : null,
    alerts,
    by_branch: await releasesByBranch(db as Db, p),
    deploy_host: sight.readable ? sight.host : null,
    deploy_host_unread: sight.readable ? null : sight.host,
    changes,
  };
}

// PLA-272: which Plania task each change ahead belongs to. A PR is a task's when the stored PR row links it, the task's
// pr_url names it, or (a squash) its merge commit is the change's commit. A change is listed when its task ships in
// this release or is the initiative a shipping phase belongs to (one PR per initiative).
async function changesOf(
  db: Q,
  p: Project,
  changes: CompareChange[],
  shipping: Task[],
  prOf: (id: string) => { number: number; repo: string } | undefined,
): Promise<NonNullable<ReleasePlan["changes"]>> {
  const repo = p.settings.github?.repo ?? "";
  const prUrl = (n: number) => `https://github.com/${repo}/pull/${n}`;
  const store = readerOf(db);
  const rows = repo ? await store.find("pullRequests", { projectId: p.id, repo, taskId: notNull() }) : [];
  const urls = [...new Set(changes.map((c) => c.pr).filter((n): n is number => n !== null))].map(prUrl);
  const byUrl = repo && urls.length ? await store.find("tasks", { projectId: p.id, prUrl: urls }) : [];
  const ids = [...new Set([...rows.map((r) => r.taskId!), ...byUrl.map((t) => t.id)])];
  const keyOf = new Map((ids.length ? await store.find("tasks", { id: ids }) : []).map((t) => [t.id, t.key]));
  const taskOf = (c: CompareChange): string | null => {
    const row = rows.find((r) => (c.pr !== null && r.number === c.pr) || (!!r.mergeSha && c.commits.some((sha) => r.mergeSha!.startsWith(sha))));
    if (row) return row.taskId;
    const pr = c.pr;
    return pr === null ? null : (byUrl.find((t) => t.prUrl === prUrl(pr))?.id ?? null);
  };
  const shipIds = new Set(shipping.map((t) => t.id));
  const parents = new Set(shipping.map((t) => t.parentId).filter((x): x is string => !!x));
  // PLA-380: only PRs of this repo; the same number in another repo is another PR.
  const inRepo = (r: string) => r.toLowerCase() === repo.toLowerCase();
  const numberHere = (t: (typeof shipping)[number]): number => {
    const pr = prOf(t.id);
    if (pr) return inRepo(pr.repo) ? pr.number : NaN;
    const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(t.prUrl ?? "");
    return m && inRepo(m[1]!) ? Number(m[2]) : NaN;
  };
  const shipPrs = new Set(shipping.map(numberHere));
  return changes.map((c) => {
    const id = taskOf(c);
    const listed = (!!id && (shipIds.has(id) || parents.has(id))) || (c.pr !== null && shipPrs.has(c.pr));
    return { pr: c.pr, title: c.title, commits: c.commits, ticket: id ? (keyOf.get(id) ?? null) : null, listed };
  });
}

// The release.merged event the owner's Lanzar wrote for this from head, if any: between the merge and the
// poller's next compare the step still shows, as merged, and Lanzar stays off.
async function mergedFromScreen(db: Q, projectId: string, fromHead: string): Promise<ReleasePlan["merged"]> {
  // Newest first; the payload's from.head_sha is matched here, the store filters on columns only.
  const merges = await readerOf(db).find("events", { projectId, type: "release.merged" }, { orderBy: [{ column: "id", desc: true }] });
  const e = merges.find((m) => (m.payload.from as { head_sha?: unknown } | null | undefined)?.head_sha === fromHead);
  if (!e) return null;
  const pl = e.payload as { merge_sha: string; pr: { url: string } };
  return { sha: pl.merge_sha, pr_url: pl.pr.url, at: e.createdAt.toISOString() };
}

/** PLA-03: tickets are waiting but the poller has no compare for these heads, so whether `from` is
 * ahead is unknown. Said as "sin datos de GitHub", never as nothing to ship. */
export const releaseUnknown = (plan: ReleasePlan | null): plan is ReleasePlan => !!plan && !plan.merged && !plan.shipped && plan.ahead === null && plan.tickets.length > 0;

/** The plan waits on the owner: `from` is ahead and carries tickets. Once the owner published this `from` head (merged),
 * it no longer waits, even before the poller's next compare catches up; a new commit on `from` clears merged. */
export const releasePending = (plan: ReleasePlan | null): plan is ReleasePlan => !!plan && !plan.merged && !plan.shipped && (plan.ahead ?? 0) > 0 && plan.tickets.length > 0;

/** PLA-347: steps are merged into `from` and the plan does not offer them yet, because what Plania holds about GitHub
 * is older than the merge (the head of `from` it knows is the one the last release shipped, or equals `into`). Not
 * "nothing to publish": the next read of GitHub brings them. False once the owner published this very head. */
export function releaseBehind(plan: ReleasePlan | null): boolean {
  if (!plan || !plan.tickets.some((t) => t.status === ST.merged)) return false;
  const offered: boolean = releasePending(plan) || releaseUnknown(plan);
  return !offered && (plan.from_stale || !plan.merged);
}
