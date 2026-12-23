// PLA-I86-8 (fork PLA-I3-19, Mantenimiento, docs/maintenance.md): the tender's three jobs. Each is a small piece of code that decides
// what the tender's run is asked to do, from what the plan, the code and the twin directory say; none is a free prompt.
//   refresh twins       asks the twin directory (src/sketches/twins.ts) which twins the project has and refreshes each.
//                       Twins are not built yet (step 11), so today the directory lists none: the job does nothing and
//                       says so. It never asks the run for anything.
//   keep documents true finds documents that no longer match what the code or the plan says: a document of the plan
//                       that names a card which does not exist or was dropped, and a Markdown file of the product's repo
//                       (at its start branch) that names a file the repo no longer has. Each finding becomes a request
//                       to the run: propose the correction as an ordinary ticket, never an edit it makes itself.
//   propose tidy-ups    finds parts of the code that keep breaking: an area (tasks.areas) with TIDY_MIN_BUGS or more bug
//                       tickets in the last TIDY_DAYS days and no open debt ticket of its own. Each one becomes a request
//                       to the run: propose one tidy-up as an ordinary ticket.
// The tickets the run creates are ordinary: create_task, in Backlog, with no mark of their own. They reach Ready, the
// review, In review and landing by the same path as any change (test/maintenance.test.ts).
// A finding whose ticket is already open (the same title) is not asked again.
// Every read is bounded: the project's docs (each text has to be scanned), then only the keys and titles found; the
// bug count is one read of the window's bug tickets, counted by area.
import { existsSync } from "node:fs";
import path from "node:path";
import type { Db } from "../../db/client.js";
import type { Project } from "../../db/schema.js";
import { ST } from "../../state/status.js";
import { readerOf } from "../../store/port.js";
import { gte } from "../../store/types.js";
import { twinDirectory, type Twin, type TwinDirectory } from "../../sketches/twins.js";
import { defineWords, say } from "../../words.js";
import { startBranchOf } from "../start-branch.js";
import { defaultGit, repoPathOf, type GitFn } from "../worktree.js";

export const TENDER_MAX_DOCS = 3;
export const TENDER_MAX_TIDY = 2;
export const TIDY_DAYS = 30;
export const TIDY_MIN_BUGS = 3;
// How many Markdown files of the repo one pass reads, at most.
export const DOC_FILES_MAX = 60;

const CLOSED: string[] = [ST.merged, ST.released, ST.done, ST.wontDo];

export type TenderDeps = { git?: GitFn; env?: NodeJS.ProcessEnv; twins?: TwinDirectory };

export type TwinsJob = { listed: number; refreshed: { service: string; ok: boolean }[]; note: string };
/** One thing the run is asked to propose as a ticket: its title (the owner reads it) and what it is about (the run). */
export type Finding = { job: "docs" | "tidy"; title: string; detail: string };
export type TenderPlan = { twins: TwinsJob; docs: Finding[]; tidy: Finding[]; skipped: { docs: number; tidy: number }; notes: string[] };

export const TENDER_WORDS = defineWords({
  es: {
    docTitle: (doc: string) => `Poner al día el documento «${doc}»`,
    tidyTitle: (area: string) => `Ordenar ${area}: se rompe seguido`,
  },
  en: {
    docTitle: (doc: string) => `Bring the document «${doc}» up to date`,
    tidyTitle: (area: string) => `Tidy up ${area}: it keeps breaking`,
  },
});

// ---- Refresh twins

export async function refreshTwins(project: Pick<Project, "id" | "slug" | "settings">, dir: TwinDirectory = twinDirectory()): Promise<TwinsJob> {
  const twins: Twin[] = await (dir.twinsOf?.(project) ?? Promise.resolve([])).catch(() => []);
  if (!twins.length) return { listed: 0, refreshed: [], note: "No twins listed: nothing to refresh." };
  const refreshed: TwinsJob["refreshed"] = [];
  for (const t of twins) {
    const out = await (dir.refresh ? dir.refresh(t) : dir.tryConnection(t)).catch(() => ({ ok: false, detail: "error" }));
    refreshed.push({ service: t.service, ok: out.ok });
  }
  const failed = refreshed.filter((r) => !r.ok).map((r) => r.service);
  return { listed: twins.length, refreshed, note: failed.length ? `Refreshed ${twins.length - failed.length} of ${twins.length} twins; failed: ${failed.join(", ")}.` : `Refreshed ${twins.length} twins.` };
}

// ---- Keep documents true

/** The card keys a text names, for a project's key prefix. */
export function keysIn(text: string, prefix: string): string[] {
  const re = new RegExp(`\\b${prefix.replace(/[^A-Za-z0-9]/g, "")}-(?:[A-Z]+)?\\d+(?:-\\d+)*\\b`, "g");
  return [...new Set(text.match(re) ?? [])];
}

// A path a Markdown file names: in backticks, or as a relative link target. Only what looks like a file of a repo.
const TICKED = /`([A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)+\.[A-Za-z0-9]{1,6})`/g;
const LINKED = /\]\((?!https?:|mailto:|#)([^)\s#]+)(?:#[^)]*)?\)/g;

/** The repo paths a Markdown file names that the repo (its file list) does not have. Pure. */
export function missingPaths(docPath: string, markdown: string, files: ReadonlySet<string>): string[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  const has = (p: string) => files.has(p) || dirs.has(p.replace(/\/$/, ""));
  const out = new Set<string>();
  for (const [, p] of markdown.matchAll(TICKED)) if (p && !p.startsWith("~") && !has(p) && !has(path.posix.normalize(path.posix.join(path.posix.dirname(docPath), p)))) out.add(p);
  for (const [, p] of markdown.matchAll(LINKED)) {
    if (!p || p.startsWith("/")) continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(docPath), decodeURIComponent(p)));
    if (resolved.startsWith("..")) continue;
    if (!has(resolved)) out.add(p);
  }
  return [...out];
}

async function planDocFindings(db: Db, p: Project): Promise<Finding[]> {
  const r = readerOf(db);
  const docs = await r.find("docs", { projectId: p.id });
  // The runner's own prompt docs are Plania's, not the product's.
  const named = docs.filter((d) => !d.title.startsWith("Prompt:")).map((d) => ({ d, keys: keysIn(d.markdown, p.keyPrefix) }));
  const all = [...new Set(named.flatMap((x) => x.keys))];
  if (!all.length) return [];
  const found = await r.find("tasks", { projectId: p.id, key: all });
  const aliases = await r.find("taskAliases", { projectId: p.id, alias: all });
  const status = new Map(found.map((t) => [t.key, t.status]));
  const known = new Set<string>([...status.keys(), ...aliases.map((a) => a.alias)]);
  const out: Finding[] = [];
  for (const { d, keys } of named) {
    const gone: string[] = [];
    const dropped: string[] = [];
    for (const k of keys) {
      if (!known.has(k)) gone.push(k);
      else if (status.get(k) === ST.wontDo) dropped.push(k);
    }
    if (!gone.length && !dropped.length) continue;
    const parts = [gone.length ? `it names cards that do not exist: ${gone.join(", ")}` : "", dropped.length ? `it names cards that were dropped (Won't do): ${dropped.join(", ")}` : ""].filter(Boolean);
    out.push({ job: "docs", title: say(TENDER_WORDS).docTitle(d.title), detail: `The plan's document "${d.title}" no longer matches the plan: ${parts.join("; ")}.` });
  }
  return out;
}

async function repoDocFindings(p: Project, deps: TenderDeps, notes: string[]): Promise<Finding[]> {
  const env = deps.env ?? process.env;
  const repo = repoPathOf(p.slug, p.settings, env);
  if (!existsSync(repo)) {
    notes.push("The product's repo is not on this machine: its documents were not read.");
    return [];
  }
  const git = deps.git ?? defaultGit;
  const base = startBranchOf(p.settings);
  let ref = `origin/${base}`;
  let list = await git(["ls-tree", "-r", "--name-only", ref], repo).catch(() => null);
  if (!list || list.code !== 0) {
    ref = base;
    list = await git(["ls-tree", "-r", "--name-only", ref], repo).catch(() => null);
  }
  if (!list || list.code !== 0) {
    notes.push(`The start branch ${base} could not be read: the repo's documents were not read.`);
    return [];
  }
  const files = new Set(
    list.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  );
  const out: Finding[] = [];
  const mds = [...files].filter((f) => /\.md$/i.test(f) && !f.startsWith("node_modules/")).sort().slice(0, DOC_FILES_MAX);
  for (const f of mds) {
    const shown = await git(["show", `${ref}:${f}`], repo).catch(() => null);
    if (!shown || shown.code !== 0) continue;
    const missing = missingPaths(f, shown.stdout, files);
    if (!missing.length) continue;
    out.push({ job: "docs", title: say(TENDER_WORDS).docTitle(path.posix.basename(f)), detail: `${f} on ${base} names files the repo no longer has: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}.` });
  }
  return out;
}

// ---- Propose tidy-ups

export async function tidyFindings(db: Db, p: Project, now: Date): Promise<Finding[]> {
  const since = new Date(now.getTime() - TIDY_DAYS * 86_400_000);
  const r = readerOf(db);
  const bugs = new Map<string, number>();
  for (const t of await r.find("tasks", { projectId: p.id, kind: "ticket", workType: "bug", createdAt: gte(since) })) for (const a of t.areas ?? []) bugs.set(a, (bugs.get(a) ?? 0) + 1);
  const many = [...bugs].filter(([, n]) => n >= TIDY_MIN_BUGS);
  if (!many.length) return [];
  const open = new Set((await r.find("tasks", { projectId: p.id, kind: "ticket", workType: "debt" })).filter((t) => !CLOSED.includes(t.status)).flatMap((t) => t.areas ?? []));
  return many
    .filter(([a]) => !open.has(a))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([a, n]) => ({ job: "tidy" as const, title: say(TENDER_WORDS).tidyTitle(a), detail: `The area ${a} had ${n} bug tickets in the last ${TIDY_DAYS} days and no open debt ticket. Propose one tidy-up there that changes no behaviour, with areas ["${a}"].` }));
}

// ---- The plan of one pass

/** What one tender pass does and asks, from the plan, the code and the twin directory. Writes nothing. */
export async function tenderPlan(db: Db, p: Project, now: Date, deps: TenderDeps = {}): Promise<TenderPlan> {
  const notes: string[] = [];
  const twins = await refreshTwins(p, deps.twins);
  const docsFound = [...(await planDocFindings(db, p)), ...(await repoDocFindings(p, deps, notes))];
  const tidyFound = await tidyFindings(db, p, now);
  const titles = [...new Set([...docsFound, ...tidyFound].map((f) => f.title))];
  const open = new Set(
    titles.length
      ? (await readerOf(db).find("tasks", { projectId: p.id, title: titles })).filter((t) => !CLOSED.includes(t.status)).map((t) => t.title)
      : [],
  );
  const fresh = (xs: Finding[]) => xs.filter((f) => !open.has(f.title));
  const docsAll = fresh(docsFound);
  const tidyAll = fresh(tidyFound);
  return {
    twins,
    docs: docsAll.slice(0, TENDER_MAX_DOCS),
    tidy: tidyAll.slice(0, TENDER_MAX_TIDY),
    skipped: { docs: Math.max(0, docsAll.length - TENDER_MAX_DOCS), tidy: Math.max(0, tidyAll.length - TENDER_MAX_TIDY) },
    notes,
  };
}

export const TENDER_MARK = "[tender]";

/** What the tender's run is asked to do: exactly the findings, each as one ordinary ticket. Null: nothing to ask. */
export function tenderReason(plan: TenderPlan): string | null {
  const items = [...plan.docs, ...plan.tidy];
  if (!items.length) return null;
  return [
    `${TENDER_MARK} Scheduled upkeep. ${plan.twins.note}`,
    "Propose each item below as one ordinary ticket with create_task (work_type debt, status Backlog, origin discovered), with exactly the title given, a scope that says what is wrong and what right looks like, and checks. Never edit a file, never move a card forward, never claim one: the ticket goes through the same scenarios, verifier and landing rules as any change. Skip an item that is not true when you look.",
    ...items.map((f, i) => `${i + 1}. Title: "${f.title}". ${f.detail}`),
  ].join("\n");
}
