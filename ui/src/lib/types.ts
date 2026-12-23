// Shapes returned by the server's /api routes (src/api/routes.ts). Timestamps are ISO-8601 UTC.
import type { Upcoming } from "./due.js";

export type Actor = { agent: string; session_id: string; machine?: string; model?: string };
export type Workspace = { machine?: string; worktree_path?: string; branch?: string };

/** One environment in a line for Inicio: what runs there and how many integration branches it trails. */
export type EnvSummary = { env: string; commit: string | null; branch: string | null; deployed_at: string | null; flags: Record<string, unknown>; behind: number };

/** 2.16: whether it is safe to open a read-only summary. The server decides; the screen does not recompute it. */
export type ReadinessState = "ready" | "caution" | "blocked" | "no_context";
export type ReadinessReason = {
  code: string;
  severity: "blocked" | "caution" | "no_context";
  text: string;
  task_key: string | null;
};
export type Readiness = {
  state: ReadinessState;
  reasons: ReadinessReason[];
  line: string;
};

export type ProjectSummary = {
  slug: string;
  /** F7: the home project while it holds no work; lists leave it out (lib/proyectos-visibles.ts). */
  quiet_home?: true;
  title: string;
  /** 2.11: the generated headline. */
  line: string;
  /** The next step, for the tiles. */
  next_line: string;
  /** 2.16: read-only. Same object as get_resume. */
  readiness: Readiness;
  /** Orden: the last audit run's count. */
  audit_count: number;
  open_questions: number;
  tasks: TaskRow[];
  next_claimable: NextClaimable | null;
  envs: EnvSummary[];
  /** Events per day, the last 7 days, oldest first. */
  activity: number[];
  /** Each open initiative's notes: what it is doing and what it needs next. */
  initiatives: InitiativeNote[];
  /** 2.10: dates in the next 14 days, and the keys past their due day. */
  upcoming?: Upcoming[];
  overdue?: string[];
};

export type InitiativeNote = {
  key: string;
  in_progress: string;
  next_action: string;
  /** Derived waits (initiative state). Absent on older payloads; Ahora drops the ones that start with "The owner". */
  waiting_on?: { key: string; on: string }[];
};

/** The next ticket an agent can take (get_next's shape without the claim). */
export type NextClaimable = {
  key: string;
  kind: "initiative" | "ticket" | "idea";
  title: string;
  summary: string;
  status: string;
  priority: string | null;
  parent_key: string | null;
  blocked_by: Blocker[];
  workspace: Workspace | null;
};

/** What set_project headline writes: since 2.11 the note beside the generated headline. */
export type HeadlineNote = { text: string; version: number; at: string | null; stale: boolean };
/** 2.11: get_resume.headline, generated from the data, plus the note. */
export type Headline = { generated: string; note: HeadlineNote };

/** 2.11: where an initiative stands, derived from its tickets, claims and blockers (src/mcp/initiative-state.ts). */
export type InitiativeState = {
  phase_now: number | null;
  done: number;
  total: number;
  in_progress: { key: string; agent: string | null }[];
  in_review: { key: string; pr: { number: number | null; url: string } | null }[];
  to_release: string[];
  waiting_on: { key: string; on: string }[];
  line: string;
};

export type Claim = { key: string; title: string; owner: Actor | null; lease_until: string | null; workspace: Workspace | null };

export type NextTicket = { key: string; title: string } | null;

export type Decision = {
  id: string;
  text: string;
  task_key: string | null;
  tags: string[];
  pinned: boolean;
  supersedes: string[];
  superseded_by: string | null;
  retired: { at: string; by: Actor | null; reason: string | null } | null;
  adr_url: string | null;
  adr_doc_id: string | null;
  decided_on: string | null;
  actor: Actor | null;
  created_at: string;
};

export type Question = {
  id: string;
  task_key: string;
  question: string;
  options: string[];
  asked_by: Actor;
  asked_at: string;
  answer: string | null;
  answered_by: Actor | null;
  answered_at: string | null;
  decision_id: string | null;
  /** True when only the screen may answer, by a click. */
  human_only?: boolean;
  /** Set when the Plania bot recorded the owner's instruction. Absent on a screen click. */
  delegated?: { message_id: string; quote: string; at: string; by: Actor } | null;
};


// get_resume: generated from the data, never hand-written.
/** 2.12: an open ticket the owner asked for on screen (origin owner), newest first. */
export type Request = {
  key: string;
  kind: string;
  parent_key: string | null;
  title: string;
  summary: string;
  status: string;
  priority: string | null;
  asked_at: string;
  claimed: boolean;
};

export type Resume = {
  headline: Headline;
  /** 2.16: read-only. The summary sheet shows it and does not recompute it. */
  readiness: Readiness;
  claims: Claim[];
  requests?: Request[];
  next_claimable: NextTicket;
  initiatives: {
    key: string;
    title: string;
    status: string;
    summary: string;
    state: InitiativeState;
    state_note: string | null;
    in_progress: { note: string; claims: Claim[] };
    next_action: { note: string; next_claimable: NextTicket };
    must_keep: Decision[];
    counts: Record<string, number>;
  }[];
  standalone: { open: number; claims: Claim[] };
  must_keep: Decision[];
  open_questions: Question[];
  /** Newest first. The summary sheet reads the first one when the headline is empty. */
  recent?: { at: string; type: string; task_key: string | null; agent: string }[];
  /** One line about what the project's agents have running on the machine, or null. */
  machine?: string | null;
  /** The generated status block; the screen reads only the release step from it. */
  status?: { release?: ReleasePlan | null };
};

// 2.10: the release step (settings.release), computed by the server.
export type ReleasePlan = {
  from: { branch: string; head_sha: string | null };
  into: { branch: string; head_sha: string | null };
  env: string;
  ahead: number | null;
  shipped: boolean;
  commits: string[];
  tickets: { key: string; title: string; status: string; pr_url: string | null }[];
  migrations: string[];
  before: { blocker_id: string; key: string; text: string }[];
  open_checks: number;
  command: string;
  // PLA-I89-3: pr once `into` takes pull requests only and the owner cannot skip that rule (the command is then a PR).
  command_route?: "push" | "pr";
  into_rule?: { requires_pr: true; owner_bypass: "always" | "pull_requests_only" | "never" | "exempt" | "unknown"; rulesets: string[] } | null;
  // 2.13: command mode shows the command; merge mode ships from the screen (Lanzar).
  mode: "command" | "merge";
  merged: { sha: string; pr_url: string; at: string } | null;
  ship: { ready: boolean; reason: ShipBlock | null };
  // PLA-I78-6: open critical/high security alerts (null: none, off or unread). Publicar warns and asks.
  alerts?: { critical: number; high: number; url: string } | null;
  // PLA-272: every change ahead; ticket null: no Plania task owns it. listed: the tickets above say it.
  changes?: { pr: number | null; title: string; commits: string[]; ticket: string | null; listed: boolean }[] | null;
};

export type ShipBlock = "mode_command" | "no_repo" | "no_github_data" | "nothing_to_ship" | "before_steps" | "open_checks" | "merged";

// POST /api/projects/:slug/release/ship: what was merged.
export type ShipResult = {
  merged: true;
  /** PLA-I79-9: the copy of production taken before merging, when the release added migrations. */
  backup?: { path: string; bytes: number } | null;
  pr: { number: number; url: string };
  merge_sha: string;
  tickets: string[];
  migrations: string[];
  // PLA-82 (F-32)
  migration_files?: string[];
  migrate?: "auto" | "manual" | null;
  // PLA-I68-1: who migrates production.
  prod_migrations?: "deploy" | "owner" | "none" | null;
  // PLA-I82-29: the project releases by branch (nothing deploys).
  by_branch?: boolean;
};

// Everything waiting on the owner (GET /api/inbox).
export type InboxGroup = "decisiones" | "pasos" | "limpieza";
export type InboxItem = {
  id: string;
  kind: "question" | "human_action" | "release" | "footprint" | "lease" | "assign";
  group: InboxGroup;
  project: string;
  key: string | null;
  task_kind: string | null;
  parent_key: string | null;
  title: string | null;
  why: string;
  options?: string[];
  /** Questions only: how soon the owner is needed (now | soon | whenever). */
  urgency?: string | null;
  /** Questions only: the screen must answer it, by a click. */
  human_only?: boolean;
  action?: string;
  target?: Record<string, unknown>;
  waiting_since: string;
  wait_s: number;
  evidence: { last_pass: { kind: string; cite: string; at: string } | null; open_checks: number } | null;
  pr_url: string | null;
  action_hint: string;
};
// A closed answer the bot recorded. The Bandeja keeps it so the owner can review the quote.
export type DelegatedReview = {
  id: string;
  project: string;
  key: string | null;
  kind: "question" | "approval" | "move";
  action: string | null;
  answer: string | null;
  quote: string;
  message_id: string;
  at: string;
};

// count and by_project: decisiones + pasos; chores: limpieza (2.10).
export type Inbox = { items: InboxItem[]; count: number; by_project: Record<string, number>; groups: Record<InboxGroup, number>; chores: number; delegated: DelegatedReview[]; /** PLA-356: Claude has no session on the machine (absent on an older server). */ signed_out?: { since: string } | null };

// Agent tokens (GET /api/tokens). The secret is only ever in the create response.
export type AgentToken = {
  id: string;
  name: string;
  agent: string;
  machine: string | null;
  scopes: string[];
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
};

/** PLA-74: what the stream (/ceo) reads: open ideas and open tickets, and the ticket counts. */
export type StreamTask = Pick<TaskRow, "key" | "kind" | "title" | "status" | "stage" | "promoted_to">;
export type StreamSummary = { slug: string; quiet_home?: true; title?: string; prefix?: string; done?: number; revision?: number; tasks: StreamTask[]; paths?: StreamPath[]; due?: { key: string; due_on: string }[]; landed?: StreamLanded[] };
/** PLA-I120-1: the idea behind a thing (its own key while it is one) and the idea stages it did not go through. */
export type StreamPath = { key: string; idea: string; skip: string[] };
/** PLA-I120-1: a step that landed in the last day or so; the screen keeps the ones of his day. */
export type StreamLanded = { key: string; title: string; at: string };

export type TaskRow = {
  key: string;
  kind: "initiative" | "ticket" | "idea";
  title: string;
  summary: string;
  status: string;
  /** Ideas only. One of idea, research, design, planning, ready. */
  stage?: string | null;
  /** Ideas only: the initiative or standalone ticket this idea became. */
  promoted_to?: string | null;
  /** Ideas only: the open question, the missing doc, or that it can move. */
  waits?: string | null;
  priority: string | null;
  work_type: string | null;
  parent_key: string | null;
  blocked_note: string | null;
  pr_url: string | null;
  branch: string | null;
  base_branch: string | null;
  version: number;
  claimed_by: Actor | null;
  lease_until: string | null;
  /** Set with the live lease: when it started and when its holder last wrote. */
  claimed_at: string | null;
  last_seen_at: string | null;
  updated_at: string;
  /** When the task was created. Ideas use it to find the oldest one still waiting. */
  created_at?: string;
  /** Keys of tasks it still waits on. */
  waits_on: string[];
  /** Held by a blocker other than a task (env, flag, metric, time, human action). */
  held: boolean;
  /** 2.10: the due day (YYYY-MM-DD) and the earliest time_after still ahead. */
  due_on: string | null;
  time_after?: string | null;
};

export type Blocker =
  | { type: "task"; task: string; status: string; satisfied: boolean }
  | { type: "env"; env: string; condition: string; value: string; current: unknown; satisfied: boolean }
  | { type: "human_action"; id: string; assignee: string; text: string; satisfied: boolean; satisfied_at: string | null; source?: "parsed"; field?: string; gating?: boolean }
  | { type: "env_flag"; env: string; flag: string; equals: unknown; current: unknown; satisfied: boolean }
  | { type: "time_after"; at: string; satisfied: boolean }
  | { type: "metric_gte"; name: string; value: number; current: number | null; satisfied: boolean };

export type Check = {
  n: number;
  text: string;
  done: boolean;
  done_at: string | null;
  done_by: Actor | null;
  evidence_id: string | null;
  waived: { at: string; by: Actor | null; reason: string | null; approval_id: string | null } | null;
  /** PLA-I105-3: a visual item delivered without photos; the delivery's photos close it. */
  waiting_photos?: boolean;
};
export type Result = {
  id: string;
  kind: string;
  verdict: string;
  cite: string;
  url: string | null;
  actor: Actor;
  at: string;
  // The structured fields (2.2) the 2.11 timeline shows.
  commit?: string | null;
  branch?: string | null;
  env?: string | null;
  command?: string | null;
  exit_code?: number | null;
  counts?: { pass?: number; fail?: number; skip?: number } | null;
  duration_s?: number | null;
  /** The branch moved past this result's commit (null: no commit, or the head is unknown). */
  stale_for_head?: boolean | null;
  /** The checks this result ticked (2.11). */
  ticked_checks?: number[];
};
export type LogEntry = { id: number; at: string; type: string; actor: Actor; payload: Record<string, unknown> };

/** One step of «por qué»: the task, its initiative, then the project goal and the company goal. */
export type WhyLink = {
  level: "task" | "initiative" | "project_goal" | "company_goal";
  key: string | null;
  title: string;
  why: string | null;
};

// The get_task shape.
export type TaskDetail = Omit<TaskRow, "claimed_by" | "lease_until"> & {
  /** PLA-I111-5: the app's parts the step reaches, from the map (PLA-I111-4); absent until the server sends it. */
  alcance?: import("./lo-que-alcanza.js").Alcance | null;
  /** Set by a status change: strings, or FOOTPRINT_LIVE for something still running on the machine. */
  warnings?: (string | { code: string; kind?: string; locator?: string; teardown?: string })[];
  aliases: string[];
  scope: string;
  phase: number | null;
  checks: Check[];
  results: Result[];
  docs: { id: string; title: string; version: number; updated_at: string }[];
  questions: Question[];
  origin: string | null;
  /** Null when the initiative (or the ticket's parent) has no goal. */
  why_chain: WhyLink[] | null;
  child_keys: string[];
  blocked_by: Blocker[];
  base_branch: string | null;
  next_action?: string;
  in_progress_note?: string;
  /** Initiatives only (2.11): the derived state, and the note as commentary. */
  state?: InitiativeState;
  state_note?: { text: string; at: string | null; stale: boolean };
  branch: string | null;
  /** PLA-157: state is the PR's own (open / merged / closed), null when only the URL is known. */
  // PLA-160: the delivery's muestra, present once finish stored one («Reabrir» picks In review or Ready by it).
  muestra?: unknown;
  pr?: { number: number | null; url: string; state?: string | null } | null;
  claim: { owner: Actor; claimed_at: string; lease_until: string; last_seen_at: string | null; live: boolean } | null;
  workspace: Workspace | null;
  log: LogEntry[];
  log_total: number;
  /** The roster seat that owns it (informational: it does not take the lease). */
  owner_agent?: { slug: string; name: string; role: string; title?: string; status?: string } | null;
  /** PLA-I107-1: the screen's read only. Its seat ended runs holding it without moving it, past the loop's limit. */
  stalled?: { agent: { slug: string; name: string; role: string | null }; turns: number; since: string | null; said: string | null } | null;
  // PLA-I108-6: why the automatic accept stopped on this step, each time it did, newest first.
  accept_holds?: { at: string; reason: string; waits: boolean }[];
};

export type ProjectDetail = { slug: string; title: string; version: number; resume: Resume; tasks: TaskRow[]; decisions: Decision[] };

export type LiveEvent = { type: "task" | "project" | "decision" | "footprint"; project: string; key?: string };

// Same sets the server validates against (src/db/schema.ts).
export const INITIATIVE_STATUSES = ["Planning", "Active", "Shipping", "Done", "On hold", "Won't do"] as const;
export const IDEA_STATUSES = ["Open", "Done", "Won't do"] as const;

// GET /api/machine: what runs and is stored on this machine for agent work (src/jobs/machine).
export type FootprintKind = "worktree" | "server" | "db_server" | "database" | "container" | "browser" | "service" | "tunnel" | "cache";
export type FootprintState = "live" | "orphan" | "stale" | "ghost" | "gone" | "released" | "self" | "system";

export type FootprintItem = {
  id: string;
  machine: string;
  kind: FootprintKind;
  locator: string;
  project: string | null;
  /** The repo directory ("plania"), set even when it is not a project. */
  repo: string | null;
  task_key: string | null;
  task_title: string | null;
  initiative_key: string | null;
  initiative_title: string | null;
  session_id: string | null;
  holder: Actor | null;
  source: "observed" | "declared" | "both";
  purpose: string;
  teardown: string;
  details: Record<string, unknown>;
  state: FootprintState;
  /** A live lease_resource on this server's port: who holds it and why. */
  lease: { name: string; project: string; holder: Actor; purpose: string; lease_until: string } | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  declared_at: string | null;
  released_at: string | null;
};

export type MachineTotals = { servers: number; databases: number; worktree_kb: number; orphan: number; stale: number };
/** An audit finding about the machine that no project audit holds (rows without a project). */
export type MachineFinding = { code: string; key: string | null; detail: string; fix_hint: string };
export type MachineBackup = { at: string | null; path: string | null; bytes: number | null; error: string | null; attempted_at: string | null };
export type Machine = { machine: string; totals: MachineTotals; backup?: MachineBackup; findings: MachineFinding[]; items: FootprintItem[] };

/** GET /api/progress/* (PLA-I19). Counts are final Done/Merged only; [PRUEBA] is already excluded. */
export type ProgressRange = "day" | "week" | "year";
export type ProgressProjectCount = { slug: string; title: string; count: number };
export type ProgressPr = { number: number; url: string; title: string };
export type ProgressImage = { before: string | null; after: string | null; all: string[] };
export type ProgressDayBucket = { date: string; weekday: string; label: string; total: number; by_project: ProgressProjectCount[] };
export type ProgressHourBucket = { hour: number; total: number; by_project: ProgressProjectCount[] };
export type ProgressMonthBucket = { month: string; label: string; total: number; by_project: ProgressProjectCount[] };
export type ProgressHeatCell = { date: string; count: number; slug: string | null };
export type ProgressWin = {
  project: string;
  project_title: string;
  key: string;
  kind: "ticket" | "initiative";
  type: string;
  type_label: string;
  title: string;
  change: string;
  at: string;
  day: string;
  prs: ProgressPr[];
  tickets: number;
  images: ProgressImage;
};
export type ProgressYear = {
  year: number;
  from: string;
  to: string;
  finished: number;
  active_days: number;
  initiatives: number;
  prs: number;
  bugs: number;
  best_streak: number;
  best_day: { date: string; count: number } | null;
  project_of_year: ProgressProjectCount | null;
  by_project: ProgressProjectCount[];
  months: ProgressMonthBucket[];
  highlights: { project: string; key: string; title: string; change: string; day: string }[];
};
export type ProgressSummary = {
  range: ProgressRange;
  timezone: string;
  date: string;
  today: string;
  from: string;
  to: string;
  label: string;
  finished: number;
  projects_touched: number;
  bugs: number;
  prs: number;
  initiatives: number;
  tickets: number;
  previous_finished: number;
  delta_pct: number | null;
  streak: {
    current: number;
    best_year: number;
    is_best: boolean;
    week: { date: string; label: string; active: boolean; upcoming: boolean }[];
  };
  buckets: ProgressDayBucket[];
  hours: ProgressHourBucket[];
  by_project: ProgressProjectCount[];
  heatmap: ProgressHeatCell[];
  year: ProgressYear;
  biggest_win: ProgressWin | null;
};
export type ProgressLogChild = { key: string; title: string; summary: string; status: string; pr_number: number | null; pr_url: string | null };
export type ProgressLogEntry = {
  id: string;
  day: string;
  time: string;
  at: string;
  project: string;
  project_title: string;
  key: string | null;
  kind: "ticket" | "initiative" | "idea" | "pr";
  type: string;
  type_label: string;
  title: string;
  summary: string;
  change: string;
  prs: ProgressPr[];
  images: ProgressImage;
  children: ProgressLogChild[];
  child_done: number;
  child_total: number;
};
export type ProgressLog = {
  from: string;
  to: string;
  timezone: string;
  counts: Record<string, number>;
  projects: ProgressProjectCount[];
  days: { date: string; weekday: string; total: number; best: boolean; by_project: ProgressProjectCount[]; entries: ProgressLogEntry[] }[];
  next_cursor: string | null;
};
export type ProgressItem = {
  project: string;
  project_title: string;
  key: string;
  kind: "ticket" | "initiative" | "idea";
  type: string;
  type_label: string;
  title: string;
  summary: string;
  change: string;
  doc: string | null;
  status: string;
  day: string | null;
  time: string | null;
  at: string | null;
  created_day: string | null;
  parent: { key: string; title: string } | null;
  prs: ProgressPr[];
  images: ProgressImage;
  children: ProgressLogChild[];
  child_done: number;
  child_total: number;
  span_days: number | null;
  timeline: { day: string; time: string; label: string; text: string }[];
};
