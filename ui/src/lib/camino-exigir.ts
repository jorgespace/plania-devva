// PLA-I78: Pruebas › Exigir, the pure part. Which checks can be required to enter a branch (only those seen on the
// recent PRs INTO that branch, with the count as proof), the recommendation built from that proof, what each tick
// lands on (an existing ruleset, or a new one and every rule it brings), and the door per branch (PLA-I78-11).
// Tested without a browser in test/i78-pruebas.test.ts.
import type { BranchRule, CaminoRead, DiscoveryGithub, GhRuleset } from "./camino-types.js";
import { readWorkflow } from "./camino-ci.js";

type Gh = Extract<DiscoveryGithub, { ok: true }>;
const gh = (r: CaminoRead): Gh | null => (r.discovery?.github.ok ? r.discovery.github : null);

/** Fewer recent PRs than this into a branch is too little proof to require anything there. */
export const MIN_PRS = 3;

/** ok: on every recent PR into the branch since it first appeared; few: too few PRs; partial: missing on some;
 * after_merge: never on a PR, only on the branch's own commits (a deploy that reports after the merge); never: neither;
 * old_read: the read predates per-PR proof, so the branch's own commits decide as before. */
export type ProofState = "ok" | "few" | "partial" | "after_merge" | "never" | "old_read";
export type Proof = { name: string; base: string; seen: number; of: number; state: ProofState; red: number };

/** The proof that a check shows on the PRs into base. The count starts at the oldest recent PR where the check
 * appeared: PRs from before the workflow existed do not count against it. */
export function proofOf(g: Gh, name: string, base: string): Proof {
  const pb = g.pr_checks?.find((x) => x.base === base);
  const onHead = !!g.checks.find((c) => c.name === name)?.branches.includes(base);
  if (!pb) return { name, base, seen: onHead ? 1 : 0, of: onHead ? 1 : 0, state: onHead ? "old_read" : "never", red: 0 };
  const prs = pb.prs; // newest first
  let oldest = -1;
  prs.forEach((p, i) => {
    if (name in p.checks) oldest = i;
  });
  if (oldest < 0) return { name, base, seen: 0, of: prs.length, state: onHead ? "after_merge" : "never", red: 0 };
  const window = prs.slice(0, oldest + 1);
  const seen = window.filter((p) => name in p.checks).length;
  const red = window.filter((p) => p.checks[name] === "bad").length;
  const state: ProofState = seen < window.length ? "partial" : window.length < MIN_PRS ? "few" : "ok";
  return { name, base, seen, of: window.length, state, red };
}

/** A tick is offered only on proof (or, on an old read, where the branch's own commits showed it). */
export const requirable = (p: Proof): boolean => p.state === "ok" || p.state === "old_read";

/** The checks worth requiring for each branch: every one that showed on all recent PRs into it. Empty when none. */
export function recommendRequired(r: CaminoRead, bases: string[]): Record<string, string[]> {
  const g = gh(r);
  const out: Record<string, string[]> = {};
  if (!g?.pr_checks) return out;
  for (const b of bases) {
    const names = g.checks.map((c) => c.name).filter((n) => proofOf(g, n, b).state === "ok");
    if (names.length) out[b] = names;
  }
  return out;
}

/** The recommendation as one sentence's parts: each group of branches that would require the same names. */
export function recommendGroups(rec: Record<string, string[]>): { names: string[]; bases: string[] }[] {
  const groups: { names: string[]; bases: string[] }[] = [];
  for (const [b, names] of Object.entries(rec)) {
    const key = [...names].sort().join("\n");
    const g = groups.find((x) => [...x.names].sort().join("\n") === key);
    if (g) g.bases.push(b);
    else groups.push({ names, bases: [b] });
  }
  return groups;
}

/** Active rulesets that cover a branch (by name, ~DEFAULT_BRANCH or ~ALL). */
export function rulesetsOn(g: Gh, branch: string): GhRuleset[] {
  return g.rules.list.filter((x) => x.enforcement === "active" && x.target === "branch" && x.branches.some((b) => b === branch || b === "~ALL" || (b === "~DEFAULT_BRANCH" && g.repo.default_branch === branch)));
}

/** PLA-I78-2: where a tick for branch lands: the Plania ruleset that exists (it is updated), or a new one Plania creates. */
export type Landing = { kind: "existing"; name: string } | { kind: "new"; name: string } | { kind: "plania_only" };
export function landingOf(r: CaminoRead, branch: string): Landing {
  const g = gh(r);
  const name = ("plania-" + branch).slice(0, 100);
  if (!g || !g.rules.available) return { kind: "plania_only" };
  if (g.rules.list.some((x) => x.name === name)) return { kind: "existing", name };
  return { kind: "new", name };
}

/** PLA-I78-2: every rule a new Plania ruleset brings, in order, and which ones the owner may switch off. */
export type NewRule = "pr" | "nodel" | "checks";
export function newRules(rule: BranchRule, checks: string[]): { id: NewRule; on: boolean; optional: boolean }[] {
  return [
    { id: "pr", on: rule.pr, optional: true },
    { id: "nodel", on: rule.nodel, optional: true },
    { id: "checks", on: checks.length > 0, optional: false },
  ];
}

/** PLA-I78-2: recent direct pushes a new rule with «solo por propuesta» would refuse. */
export function refusedPushes(r: CaminoRead, branch: string) {
  return gh(r)?.direct_pushes?.[branch] ?? [];
}

/** PLA-I78-11: the other rules of a ruleset, as ids the words name (required checks are shown on their own). */
export type RuleWord = "pr" | "approvals" | "nodel" | "noforce" | "linear" | "signed" | "nobypass" | "bypass" | "other";
export function ruleWords(x: GhRuleset): { id: RuleWord; n?: number }[] {
  const t = x.rule_types ?? [];
  const out: { id: RuleWord; n?: number }[] = [];
  if (t.includes("pull_request")) out.push({ id: "pr" }, { id: "approvals", n: x.approvals ?? 0 });
  if (t.includes("deletion")) out.push({ id: "nodel" });
  if (t.includes("non_fast_forward")) out.push({ id: "noforce" });
  if (t.includes("required_linear_history")) out.push({ id: "linear" });
  if (t.includes("required_signatures")) out.push({ id: "signed" });
  const known = ["pull_request", "deletion", "non_fast_forward", "required_linear_history", "required_signatures", "required_status_checks", "creation", "update"];
  if (t.some((y) => !known.includes(y))) out.push({ id: "other" });
  if (x.rule_types) out.push(x.bypass ? { id: "bypass", n: x.bypass } : { id: "nobypass" });
  return out;
}

/** PLA-I78-11: a ruleset that asks for checks nobody produces (no workflow job, never seen): a leftover. */
export function leftover(g: Gh, x: GhRuleset, produced: string[]): string[] {
  return x.required_checks.filter((n) => !produced.includes(n) && !g.checks.some((c) => c.name === n));
}

/** PLA-I78-11: what a PR into the branch can do today: merge with red checks, or wait for which names. */
export type Today = { kind: "unprotected" } | { kind: "no_checks"; rule: boolean } | { kind: "requires"; names: string[] };
export function todayOf(r: CaminoRead, branch: string, required: string[]): Today {
  const g = gh(r);
  const rules = g ? rulesetsOn(g, branch) : [];
  const prot = rules.length > 0 || !!g?.branches.find((b) => b.name === branch)?.protected;
  if (required.length) return { kind: "requires", names: required };
  if (!prot) return { kind: "unprotected" };
  return { kind: "no_checks", rule: true };
}

/** PLA-I78-11: open PRs into branch that a new list of required checks would hold (a name missing or red on them). */
export function blockedOpen(r: CaminoRead, branch: string, names: string[]): { number: number; head: string; missing: string[] }[] {
  const pb = gh(r)?.pr_checks?.find((x) => x.base === branch);
  if (!pb || !names.length) return [];
  return pb.prs
    .filter((p) => p.state === "open")
    .map((p) => ({ number: p.number, head: p.head, missing: names.filter((n) => p.checks[n] !== "ok" && p.checks[n] !== "wait") }))
    .filter((p) => p.missing.length > 0);
}

/** PLA-I78-11: which workflow and job make each check name (from the workflow files GitHub holds). */
export function producers(r: CaminoRead): Record<string, { wf: string; job: string; path: string }> {
  const out: Record<string, { wf: string; job: string; path: string }> = {};
  for (const f of gh(r)?.workflow_files ?? []) {
    const wf = readWorkflow(f.path, f.text);
    for (const j of wf.jobs) {
      const names = j.matrix ? wf.checkNames.filter((n) => n === j.name || n.startsWith(j.name + " (") || n.startsWith(j.name.replace(/\$\{\{[^}]*\}\}.*$/, "").trim())) : [j.name];
      for (const n of names) out[n] ??= { wf: wf.name, job: j.id, path: f.path };
    }
  }
  return out;
}
