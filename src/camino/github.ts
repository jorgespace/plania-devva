// PLA-I68-2: what Camino reads from GitHub, and the one client every Camino call to GitHub goes through (F3+ writes too).
// The token is the project's saved GitHub key when there is one (src/camino/keys.ts), else the one the poller uses
// (settings.github.token_env, ~/.config/plania/github-token, then `gh auth token`). It is only ever a header.
// Discovery reads, never writes: the repo and its merge settings, branches with ahead/behind against the default
// branch, rulesets (a private repo on GitHub Free answers 403/404: the plan does not allow them), workflows and their
// files, check names seen in the last 7 days per branch, recent runs, the last 200 non-merge commits, and the
// account's repos for the pickers.
import type { DiscoveryGithub, GhBranch, GhCheckSeen, GhCommit, GhFile, GhPrBase, GhPush, GhRuleset, GhRun, GhSecState, GhSecurity, GhWfHealth, GhWorkflow } from "./types.js";
import type { HttpFetch } from "./providers.js";

export type GhResponse = { status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> };
export type GhApi = {
  source: string;
  call(method: string, path: string, body?: unknown): Promise<GhResponse>;
};

const API = "https://api.github.com";

/** A GitHub client over fetch with one token. Paths start with /. */
export function ghApi(token: string, source: string, fetch: HttpFetch, timeoutMs = 15_000): GhApi {
  return {
    source,
    async call(method, path, body) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        return await fetch(`${API}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "plania",
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: ctl.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");
async function getJson<T>(api: GhApi, path: string): Promise<{ status: number; data: T | null; headers: GhResponse["headers"] }> {
  try {
    const r = await api.call("GET", path);
    const data = r.status >= 200 && r.status < 300 ? ((await r.json()) as T) : null;
    return { status: r.status, data, headers: r.headers };
  } catch {
    return { status: 0, data: null, headers: { get: () => null } };
  }
}

/** Runs fns with at most n at once, keeping order. */
export async function limited<T>(n: number, fns: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = new Array(fns.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, fns.length) }, async () => {
      while (i < fns.length) {
        const k = i++;
        out[k] = await fns[k]!();
      }
    }),
  );
  return out;
}

const AI_TRAILER = /^co-authored-by:.*\b(claude|anthropic|copilot|chatgpt|openai|gpt|cursor|codex|gemini|devin)\b/im;
/** A commit message carries an AI co-author trailer. */
export const hasAiTrailer = (message: string): boolean => AI_TRAILER.test(message);

const isoDate = (v: string | null): string | null => {
  if (!v) return null;
  const d = new Date(v.replace(/ UTC$/, "Z").replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

type RepoJson = {
  full_name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
  permissions?: { admin?: boolean; push?: boolean };
  allow_squash_merge?: boolean;
  allow_merge_commit?: boolean;
  allow_rebase_merge?: boolean;
  delete_branch_on_merge?: boolean;
  allow_update_branch?: boolean;
  squash_merge_commit_title?: string;
  security_and_analysis?: { dependabot_security_updates?: { status?: string } } | null;
};

/** PLA-I78-12: how many days of runs Corridas reads (it was 7; the trend needs more). */
export const RUNS_DAYS = 30;
/** PLA-I78-1: how many recent PRs into each role branch are read for the checks they got. */
export const PRS_PER_BASE = 10;

type CheckRunJson = { name: string; app?: { slug?: string } | null; status?: string; conclusion?: string | null; completed_at: string | null; started_at: string | null };
type StatusJson = { context: string; state?: string; updated_at: string };
const runState = (c: CheckRunJson): "ok" | "bad" | "wait" => (c.status && c.status !== "completed" ? "wait" : c.conclusion === "success" || c.conclusion === "neutral" || c.conclusion === "skipped" ? "ok" : c.conclusion ? "bad" : "wait");
const statusState = (s: StatusJson): "ok" | "bad" | "wait" => (s.state === "success" ? "ok" : s.state === "pending" ? "wait" : "bad");

/** PLA-I78-3: one security endpoint read as on/off/unknown. GitHub answers 404 both when the setting is off and when the
 * token may not see it, so a 404 counts as «off» only for a token with admin rights on the repo. */
async function secRead(api: GhApi, path: string, admin: boolean, scopes: string[] | null): Promise<GhSecState & { paused?: boolean }> {
  const noScope = scopes !== null && !scopes.includes("repo");
  try {
    const r = await api.call("GET", path);
    if (r.status === 204) return { state: "on" };
    if (r.status === 200) {
      const d = (await r.json().catch(() => null)) as { enabled?: boolean; paused?: boolean } | null;
      return d && typeof d.enabled === "boolean" ? { state: d.enabled ? "on" : "off", paused: !!d.paused } : { state: "unknown", reason: "error" };
    }
    if (r.status === 404 && admin && !noScope) return { state: "off" };
    if (r.status === 404 || r.status === 403) return { state: "unknown", reason: noScope ? "no_scope" : !admin ? "no_admin" : "error" };
    return { state: "unknown", reason: "error" };
  } catch {
    return { state: "unknown", reason: "error" };
  }
}

/** PLA-I78-3/6: the repo's security settings and, when alerts are on, the open ones by severity. */
export async function readSecurity(api: GhApi, repo: string, rj: { html_url: string; permissions?: { admin?: boolean }; security_and_analysis?: RepoJson["security_and_analysis"] }, scopes: string[] | null): Promise<GhSecurity> {
  const R = `/repos/${enc(repo)}`;
  const admin = !!rj.permissions?.admin;
  const [alerts, fixesRaw] = await Promise.all([secRead(api, `${R}/vulnerability-alerts`, admin, scopes), secRead(api, `${R}/automated-security-fixes`, admin, scopes)]);
  // The repo GET carries the same fact for admins; it settles a fixes read that failed.
  const sa = rj.security_and_analysis?.dependabot_security_updates?.status;
  const fixes = fixesRaw.state === "unknown" && (sa === "enabled" || sa === "disabled") ? { state: sa === "enabled" ? ("on" as const) : ("off" as const) } : fixesRaw;
  let open: GhSecurity["open"] = null;
  let open_reason: GhSecurity["open_reason"] = null;
  if (alerts.state === "on") {
    const counts = { critical: 0, high: 0, medium: 0, low: 0 };
    let failed: GhSecurity["open_reason"] = null;
    for (let page = 1; page <= 3; page++) {
      const a = await getJson<{ security_advisory?: { severity?: string }; security_vulnerability?: { severity?: string } }[]>(api, `${R}/dependabot/alerts?state=open&per_page=100&page=${page}`);
      if (!a.data) {
        failed = a.status === 403 ? "no_scope" : "error";
        break;
      }
      for (const x of a.data) {
        const sev = (x.security_vulnerability?.severity ?? x.security_advisory?.severity ?? "low") as keyof typeof counts;
        if (sev in counts) counts[sev]++;
      }
      if (a.data.length < 100) break;
    }
    if (failed) open_reason = failed;
    else open = { ...counts, url: `${rj.html_url}/security/dependabot` };
  } else open_reason = alerts.state === "off" ? "off" : alerts.reason === "no_scope" ? "no_scope" : "error";
  return { alerts, fixes, open, open_reason };
}

/** PLA-I70-20: how many branches get ahead/behind (a branch with no count never offers «Borrar»); role branches first. */
const COMPARE_MAX = 60;

/** Everything Camino reads from GitHub for one repo. roles: the branches whose rules and checks matter first. */
export async function discoverGithub(api: GhApi, repo: string, roles: string[], now: Date): Promise<DiscoveryGithub> {
  const R = `/repos/${enc(repo)}`;
  const me = await getJson<{ login: string }>(api, "/user");
  if (me.status === 401) return { ok: false, error: "unauthorized" };
  if (me.status === 0) return { ok: false, error: "network" };
  const scopes = me.headers.get("x-oauth-scopes");
  const token = { source: api.source, scopes: scopes === null ? null : scopes.split(",").map((s) => s.trim()).filter(Boolean), expires_at: isoDate(me.headers.get("github-authentication-token-expiration")) };
  const reposRes = await getJson<{ full_name: string }[]>(api, "/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member");
  const repos = (reposRes.data ?? []).map((r) => r.full_name).slice(0, 100);

  const repoRes = await getJson<RepoJson>(api, R);
  if (repoRes.status === 404) return { ok: false, error: "not_found", repos };
  if (repoRes.status === 401 || repoRes.status === 403) return { ok: false, error: "unauthorized", repos };
  if (!repoRes.data) return { ok: false, error: "network", repos };
  const rj = repoRes.data;
  const def = rj.default_branch;

  const [branchesRes, rulesRes, wfRes, runsRes, depRes, c1, c2] = await Promise.all([
    getJson<{ name: string; commit: { sha: string }; protected: boolean }[]>(api, `${R}/branches?per_page=100`),
    getJson<{ id: number; name: string; enforcement: string; target: string }[]>(api, `${R}/rulesets?per_page=100`),
    getJson<{ workflows: { id: number; name: string; path: string; state: string }[] }>(api, `${R}/actions/workflows?per_page=100`),
    getJson<{ workflow_runs: any[] }>(api, `${R}/actions/runs?per_page=100&created=>=${new Date(now.getTime() - RUNS_DAYS * 86_400_000).toISOString().slice(0, 10)}`),
    getJson<{ content: string; sha: string; path: string }>(api, `${R}/contents/.github/dependabot.yml?ref=${encodeURIComponent(def)}`),
    getJson<{ sha: string; parents: unknown[]; commit: { message: string; author: { date: string } | null } }[]>(api, `${R}/commits?sha=${encodeURIComponent(def)}&per_page=100&page=1`),
    getJson<{ sha: string; parents: unknown[]; commit: { message: string; author: { date: string } | null } }[]>(api, `${R}/commits?sha=${encodeURIComponent(def)}&per_page=100&page=2`),
  ]);

  // Branches: ahead/behind against the default branch for the role branches first, then the most recent others.
  const raw = branchesRes.data ?? [];
  const order = [...raw].sort((a, b) => Number(roles.includes(b.name)) - Number(roles.includes(a.name)));
  const compared = await limited(
    6,
    order.slice(0, COMPARE_MAX).map((b) => async () => {
      if (b.name === def) return { name: b.name, ahead: 0, behind: 0 };
      const c = await getJson<{ ahead_by: number; behind_by: number }>(api, `${R}/compare/${encodeURIComponent(def)}...${encodeURIComponent(b.name)}`);
      return { name: b.name, ahead: c.data?.ahead_by ?? null, behind: c.data?.behind_by ?? null };
    }),
  );
  const cmp = new Map(compared.map((c) => [c.name, c]));
  const branches: GhBranch[] = raw.map((b) => ({ name: b.name, sha: b.commit.sha, ahead: cmp.get(b.name)?.ahead ?? null, behind: cmp.get(b.name)?.behind ?? null, protected: !!b.protected }));

  // Rulesets: a 403 or 404 on a private repo means the plan does not allow them (GitHub Free).
  let rules: { available: boolean; reason: "plan" | "forbidden" | null; list: GhRuleset[] };
  if (rulesRes.data) {
    const full = await limited(
      4,
      rulesRes.data.map((r) => async () => {
        const d = await getJson<{ id: number; name: string; enforcement: string; target: string; conditions?: { ref_name?: { include?: string[] } }; rules?: { type: string; parameters?: { required_status_checks?: { context: string }[]; required_approving_review_count?: number; allowed_merge_methods?: string[] } }[]; bypass_actors?: unknown[]; current_user_can_bypass?: string }>(api, `${R}/rulesets/${r.id}`);
        const x = d.data ?? { ...r };
        return {
          id: x.id,
          name: x.name,
          enforcement: x.enforcement,
          target: x.target,
          branches: (x.conditions?.ref_name?.include ?? []).map((s) => s.replace(/^refs\/heads\//, "")),
          required_checks: (x.rules ?? []).flatMap((ru) => ru.parameters?.required_status_checks?.map((c) => c.context) ?? []),
          plania: x.name.startsWith("plania-"),
          ...(d.data
            ? {
                rule_types: (x.rules ?? []).map((ru) => ru.type),
                bypass: Array.isArray(d.data.bypass_actors) ? d.data.bypass_actors.length : 0,
                approvals: (x.rules ?? []).find((ru) => ru.type === "pull_request")?.parameters?.required_approving_review_count ?? null,
                // PLA-I89-3: whether the owner (the token's user) may skip it, and how a PR into it may merge.
                can_bypass: d.data.current_user_can_bypass ?? null,
                merge_methods: (x.rules ?? []).find((ru) => ru.type === "pull_request")?.parameters?.allowed_merge_methods ?? null,
              }
            : {}),
        } satisfies GhRuleset;
      }),
    );
    rules = { available: true, reason: null, list: full };
  } else {
    rules = { available: false, reason: rj.private && (rulesRes.status === 403 || rulesRes.status === 404) ? "plan" : "forbidden", list: [] };
  }

  const workflows: GhWorkflow[] = (wfRes.data?.workflows ?? []).map((w) => ({ id: w.id, name: w.name, path: w.path, state: w.state }));
  const workflow_files = (
    await limited(
      4,
      workflows
        .filter((w) => w.path.startsWith(".github/workflows/"))
        .slice(0, 12)
        .map((w) => async () => {
          const f = await getJson<{ content: string; sha: string }>(api, `${R}/contents/${enc(w.path)}?ref=${encodeURIComponent(def)}`);
          return f.data ? ({ path: w.path, text: Buffer.from(f.data.content, "base64").toString("utf8"), sha: f.data.sha } satisfies GhFile) : null;
        }),
    )
  ).filter((f): f is GhFile => !!f);
  const dependabot: GhFile | null = depRes.data ? { path: ".github/dependabot.yml", text: Buffer.from(depRes.data.content, "base64").toString("utf8"), sha: depRes.data.sha } : null;

  const runs: GhRun[] = (runsRes.data?.workflow_runs ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    branch: r.head_branch,
    event: r.event,
    status: r.status,
    conclusion: r.conclusion ?? null,
    head_sha: r.head_sha,
    created_at: r.created_at,
    updated_at: r.updated_at,
    attempt: r.run_attempt ?? 1,
    url: r.html_url,
    workflow_id: r.workflow_id ?? null,
    pr: Array.isArray(r.pull_requests) && r.pull_requests[0]?.base?.ref ? { number: r.pull_requests[0].number, base: r.pull_requests[0].base.ref } : null,
    failed_step: null,
  }));
  // PLA-I78-12: the step that failed, for the most recent failures (one call each).
  await limited(
    4,
    runs
      .filter((x) => x.conclusion === "failure")
      .slice(0, 8)
      .map((x) => async () => {
        const j = await getJson<{ jobs: { name: string; conclusion: string | null; steps?: { name: string; conclusion: string | null }[] }[] }>(api, `${R}/actions/runs/${x.id}/jobs?filter=latest&per_page=30`);
        const job = j.data?.jobs.find((jj) => jj.conclusion === "failure");
        const step = job?.steps?.find((st) => st.conclusion === "failure");
        if (job) x.failed_step = { job: job.name, step: step?.name ?? "" };
      }),
  );

  // Check names seen in 7 days, per branch: the role branches' heads and the heads of recent runs.
  const heads = new Map<string, { branch: string; at: string }>();
  for (const b of branches.filter((x) => roles.includes(x.name) || x.name === def)) heads.set(b.sha, { branch: b.name, at: now.toISOString() });
  for (const r of runs) if (heads.size < 14 && !heads.has(r.head_sha)) heads.set(r.head_sha, { branch: r.branch, at: r.updated_at });
  const seen = new Map<string, GhCheckSeen>();
  const note = (name: string, app: string | null, branch: string, at: string) => {
    const s = seen.get(name) ?? { name, app, branches: [], last_at: at };
    if (!s.branches.includes(branch)) s.branches.push(branch);
    if (at > s.last_at) s.last_at = at;
    seen.set(name, s);
  };
  await limited(
    4,
    [...heads.entries()].map(([sha, h]) => async () => {
      const [cr, st] = await Promise.all([
        getJson<{ check_runs: { name: string; app?: { slug?: string } | null; completed_at: string | null; started_at: string | null }[] }>(api, `${R}/commits/${sha}/check-runs?per_page=100`),
        getJson<{ statuses: { context: string; updated_at: string }[] }>(api, `${R}/commits/${sha}/status`),
      ]);
      for (const c of cr.data?.check_runs ?? []) note(c.name, c.app?.slug ?? null, h.branch, c.completed_at ?? c.started_at ?? h.at);
      for (const s of st.data?.statuses ?? []) note(s.context, null, h.branch, s.updated_at ?? h.at);
    }),
  );
  // PLA-I78-1: a check is requirable for branch B when it shows on PRs whose base is B, not on B's own commits (Vercel
  // reports on main only after a merge). The last PRs into each role branch, with what their head commit got.
  const roleBases = [...new Set([...roles, def])];
  const pullsRes = await getJson<{ number: number; state: "open" | "closed"; created_at: string; merged_at: string | null; head: { sha: string; ref: string }; base: { ref: string }; user?: { login?: string } | null }[]>(api, `${R}/pulls?state=all&sort=created&direction=desc&per_page=100`);
  const pulls = pullsRes.data ?? [];
  const pr_checks: GhPrBase[] = await Promise.all(
    roleBases.map(async (base) => {
      const into = pulls.filter((x) => x.base.ref === base && (x.state === "open" || x.merged_at)).slice(0, PRS_PER_BASE);
      const prs = await limited(
        4,
        into.map((x) => async () => {
          const [cr, st] = await Promise.all([
            getJson<{ check_runs: CheckRunJson[] }>(api, `${R}/commits/${x.head.sha}/check-runs?per_page=100`),
            getJson<{ statuses: StatusJson[] }>(api, `${R}/commits/${x.head.sha}/status`),
          ]);
          const got: Record<string, "ok" | "bad" | "wait"> = {};
          for (const c of cr.data?.check_runs ?? []) {
            got[c.name] = runState(c);
            note(c.name, c.app?.slug ?? null, `pr:${base}`, c.completed_at ?? c.started_at ?? x.created_at);
          }
          for (const s of st.data?.statuses ?? []) {
            got[s.context] = statusState(s);
            note(s.context, null, `pr:${base}`, s.updated_at ?? x.created_at);
          }
          return { number: x.number, head: x.head.ref, state: x.state, created_at: x.created_at, merged_at: x.merged_at, checks: got, author: x.user?.login ?? null };
        }),
      );
      return { base, prs };
    }),
  );
  // PLA-I78-2: pushes made straight to a role branch (not a PR merge) in 30 days: a new rule would refuse them.
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const direct_pushes: Record<string, GhPush[]> = {};
  await Promise.all(
    roleBases.map(async (b) => {
      const a = await getJson<{ timestamp: string; activity_type: string; after: string; actor?: { login?: string } | null }[]>(api, `${R}/activity?ref=${encodeURIComponent(`refs/heads/${b}`)}&activity_type=push&per_page=30`);
      if (a.data) direct_pushes[b] = a.data.filter((x) => x.activity_type === "push" && x.timestamp >= monthAgo).map((x) => ({ at: x.timestamp, actor: x.actor?.login ?? null, sha: x.after }));
    }),
  );
  // PLA-I78-7: what the repo itself tracks at its root (lockfiles), not what the local folder has.
  const rootRes = await getJson<{ name: string; type: string }[]>(api, `${R}/contents/?ref=${encodeURIComponent(def)}`);
  const root_files = rootRes.data ? rootRes.data.filter((x) => x.type === "file").map((x) => x.name) : null;
  // PLA-I78-9: each workflow's runs over 90 days, and whether any ever passed.
  const wf_health: Record<string, GhWfHealth> = {};
  await limited(
    4,
    workflows.slice(0, 12).map((wf) => async () => {
      const [all, good] = await Promise.all([
        getJson<{ total_count: number; workflow_runs: any[] }>(api, `${R}/actions/workflows/${wf.id}/runs?per_page=30`),
        getJson<{ total_count: number }>(api, `${R}/actions/workflows/${wf.id}/runs?status=success&per_page=1`),
      ]);
      if (!all.data) return;
      const list = all.data.workflow_runs ?? [];
      const l = list[0];
      wf_health[String(wf.id)] = {
        total: all.data.total_count ?? list.length,
        success: good.data?.total_count ?? list.filter((x) => x.conclusion === "success").length,
        last: l ? { conclusion: l.conclusion ?? null, at: l.updated_at ?? l.created_at, event: l.event, url: l.html_url } : null,
        recent: list.slice(0, 30).map((x) => ({ conclusion: x.conclusion ?? null, at: x.created_at })),
      };
    }),
  );
  const security = await readSecurity(api, repo, rj, token.scopes);

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  // A check seen on a PR into a role branch stays listed whatever its age; one seen only on heads, for 7 days.
  const checks = [...seen.values()]
    .filter((c) => c.last_at >= weekAgo || c.branches.some((b) => b.startsWith("pr:")))
    .map((c) => ({ ...c, branches: c.branches.filter((b) => !b.startsWith("pr:")) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const commits: GhCommit[] = [...(c1.data ?? []), ...(c2.data ?? [])]
    .filter((c) => (c.parents?.length ?? 0) <= 1)
    .slice(0, 200)
    .map((c) => ({ sha: c.sha, message: c.commit.message.slice(0, 2000), date: c.commit.author?.date ?? "" }));

  return {
    ok: true,
    repo: {
      full_name: rj.full_name,
      private: rj.private,
      default_branch: def,
      admin: !!rj.permissions?.admin,
      push: !!rj.permissions?.push,
      html_url: rj.html_url,
      merge:
        rj.allow_squash_merge === undefined
          ? null
          : { squash: !!rj.allow_squash_merge, merge: !!rj.allow_merge_commit, rebase: !!rj.allow_rebase_merge, delete_on_merge: !!rj.delete_branch_on_merge, suggest_update: !!rj.allow_update_branch, squash_title: rj.squash_merge_commit_title ?? null },
    },
    token,
    branches,
    branches_total: raw.length,
    rules,
    workflows,
    workflow_files,
    dependabot,
    checks,
    runs,
    commits,
    repos,
    pr_checks,
    direct_pushes,
    security,
    root_files,
    wf_health,
    runs_days: RUNS_DAYS,
  };
}
