import type { Db } from "../db/client.js";
import type { Project, ProjectSettings } from "../db/schema.js";
import { checkVelocidad } from "../runner/velocidad.js";
import { uowOf } from "../store/port.js";
import type { Row, TableName, UnitOfWork } from "../store/types.js";
import { ToolError } from "./errors.js";
import { headlineWarnings } from "./owner-lines.js";
import { checkReleaseSettings } from "./release-plan.js";
import { parseCaptureSettings } from "../captures/settings.js";
import { parseQaSettings } from "../runner/qa-settings.js";
import { parseSealedSettings } from "../runner/sealed.js";
import { parseNightSettings } from "../runner/night/settings.js"; // PLA-I3-14
import { parseWorldSettings } from "../world/settings.js";
import { parseAskingSettings } from "../asking/levels.js";
import { CREWS, onFunctions } from "../runner/functions.js";
import { ensureFunctionSeats } from "../runner/function-seats.js";
import { parseMaquinasSettings } from "../maquinas/settings.js";
import { parseLocalSettings } from "../runner/repo-check.js";
import { startBranchProblem } from "../runner/start-branch.js";
import { TEXT_LIMITS } from "./limits.js";
import { ENV_NAME, settableKeys } from "./settings-registry.js";
import { findProject } from "./queries.js";
import { iso, writeTx, type Ctx, type Q } from "./tx.js";

// The project's own text: title, body (stack, repo, prod, constraints), rules (project-specific
// additions to the protocol) and the headline (one line on where it stands, ≤ 280 chars).
// Replaced with the version you read; rules_version moves with the rules, headline_version with the headline.


// settings merge key by key; null removes one. Secrets never: integrations name env vars.
// PLA-I2-6: an owner-only key (src/mcp/settings-registry.ts) is taken only from the owner's screen (ctx.human); from
// an agent it is refused like an unknown key, so an agent cannot weaken a control the owner keeps (I46-10 #4).
function mergeSettings(current: ProjectSettings, patch: Record<string, unknown>, human: boolean): ProjectSettings {
  const allowed = settableKeys(human);
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (!(allowed as readonly string[]).includes(k)) throw new ToolError("INVALID_FILTER", { field: `settings.${k}`, allowed });
    if (v === null) delete next[k];
    else next[k] = v;
  }
  if (next.release_on !== undefined && !["env", "branch"].includes(String(next.release_on))) throw new ToolError("INVALID_FILTER", { field: "settings.release_on", allowed: ["env", "branch"] });
  if (next.auto_done !== undefined && typeof next.auto_done !== "boolean") throw new ToolError("INVALID_FILTER", { field: "settings.auto_done", allowed: [true, false] });
  checkVelocidad(next.velocidad);
  if (next.claim_from !== undefined && !["backlog", "ready"].includes(String(next.claim_from))) throw new ToolError("INVALID_FILTER", { field: "settings.claim_from", allowed: ["backlog", "ready"] });
  if (next.branch_pattern !== undefined) {
    try {
      new RegExp(String(next.branch_pattern));
    } catch {
      throw new ToolError("INVALID_FILTER", { field: "settings.branch_pattern", hint: "a valid regular expression" });
    }
  }
  if (next.release_target !== undefined && !/^[a-z][a-z0-9_-]{0,29}$/.test(String(next.release_target))) throw new ToolError("INVALID_FILTER", { field: "settings.release_target" });
  // PLA-I2-6: the keys the screen writes, now in the one list (src/mcp/settings-registry.ts). Checked when sent, so
  // an odd value stored before never blocks an unrelated save.
  for (const k of ["plan_approval", "auto_accept", "auto_accept_invisible"] as const) {
    if (patch[k] != null && typeof next[k] !== "boolean") throw new ToolError("INVALID_FILTER", { field: `settings.${k}`, allowed: [true, false] });
  }
  if (patch.preview_url != null) {
    const u = String(next.preview_url);
    if (typeof next.preview_url !== "string" || u.length > 300 || !/^https?:\/\/\S+$/.test(u)) throw new ToolError("INVALID_FILTER", { field: "settings.preview_url", hint: "an http or https address" });
  }
  if (patch.next_first != null && (typeof next.next_first !== "string" || !/^[A-Z][A-Z0-9]*-[A-Z0-9-]+$/.test(next.next_first))) throw new ToolError("INVALID_FILTER", { field: "settings.next_first", hint: "a ticket key" });
  if (patch.runner != null && (typeof next.runner !== "object" || next.runner === null || Array.isArray(next.runner))) throw new ToolError("INVALID_FILTER", { field: "settings.runner" });
  // PLA-I2-6: a token is named by its variable, never given: a value that is not a variable's name is refused.
  for (const k of ["github", "vercel"] as const) {
    const te = (patch[k] as { token_env?: unknown } | null | undefined)?.token_env;
    if (te !== undefined && (typeof te !== "string" || !ENV_NAME.test(te))) throw new ToolError("INVALID_FILTER", { field: `settings.${k}.token_env`, hint: "the NAME of an environment variable (A-Z, 0-9, _), never the token" });
  }
  if (next.release !== undefined) next.release = checkReleaseSettings(next.release);
  // PLA-I46-6: how Plania reaches the running app (src/captures/settings.ts).
  if (next.capture !== undefined) {
    const c = parseCaptureSettings(next.capture);
    if (!c.ok) throw new ToolError("INVALID_FILTER", { field: c.field, hint: c.hint });
    next.capture = c.settings;
  }
  // PLA-I46-9: the QA lane's verify list (src/runner/qa-settings.ts).
  if (next.qa !== undefined) {
    const q = parseQaSettings(next.qa);
    if (!q.ok) throw new ToolError("INVALID_FILTER", { field: q.field, hint: q.hint });
    next.qa = q.settings;
  }
  // PLA-I3-14: El turno de noche (src/runner/night/settings.ts).
  if (next.night !== undefined) {
    const nt = parseNightSettings(next.night);
    if (!nt.ok) throw new ToolError("INVALID_FILTER", { field: nt.field, hint: nt.hint });
    next.night = nt.settings as never;
  }
  // PLA-I3-7: runs in a container (src/runner/sealed.ts).
  if (next.sealed !== undefined) {
    const sl = parseSealedSettings(next.sealed);
    if (!sl.ok) throw new ToolError("INVALID_FILTER", { field: sl.field, hint: sl.hint });
    next.sealed = sl.settings;
  }
  // PLA-I3-8: El mundo (src/world/settings.ts).
  if (next.world !== undefined) {
    const wd = parseWorldSettings(next.world);
    if (!wd.ok) throw new ToolError("INVALID_FILTER", { field: wd.field, hint: wd.hint });
    next.world = wd.settings;
  }
  // PLA-I3-15: «Cuándo me pregunta» (src/asking/levels.ts). A fixed kind below always is refused here, from any caller.
  if (next.asking !== undefined) {
    const ak = parseAskingSettings(next.asking);
    if (!ak.ok) throw new ToolError("INVALID_FILTER", { field: ak.field, hint: ak.hint });
    next.asking = ak.settings;
  }
  // PLA-I3-12: the ten roles or the four functions (src/runner/functions.ts).
  if (next.crew !== undefined && !(CREWS as readonly string[]).includes(String(next.crew))) throw new ToolError("INVALID_FILTER", { field: "settings.crew", allowed: [...CREWS] });
  // PLA-I48-2: the floor's Máquinas (src/maquinas/settings.ts): env file name, migrate and seed commands, migrations folder.
  if (next.maquinas !== undefined) {
    const m = parseMaquinasSettings(next.maquinas);
    if (!m.ok) throw new ToolError("INVALID_FILTER", { field: m.field, hint: m.hint });
    next.maquinas = m.settings;
  }
  // NEWPROJ-3: where the code is on this machine (repo_path) or that there is none yet (no_code). Shape only.
  if (next.local !== undefined) {
    const l = parseLocalSettings(next.local);
    if (!l.ok) throw new ToolError("INVALID_FILTER", { field: l.field, hint: l.hint });
    next.local = l.settings;
  }
  // PLA-I2-5: the start branch (src/runner/start-branch.ts): a valid branch name, never a protected one.
  if (next.start_branch !== undefined) {
    const problem = startBranchProblem(next.start_branch);
    if (problem) throw new ToolError("INVALID_FILTER", { field: "settings.start_branch", hint: problem });
  }
  if (next.marca !== undefined && next.marca !== null) {
    const m = next.marca as { native?: unknown; extras?: unknown };
    // PLA-I69-3: extras, the extra surfaces switched on: {avisos, atajos, capturas, prueba} as booleans.
    const EX = ["avisos", "atajos", "capturas", "prueba"];
    const ex = m && typeof m === "object" ? (m.extras as Record<string, unknown> | undefined) : undefined;
    const badExtras = ex !== undefined && (typeof ex !== "object" || ex === null || Array.isArray(ex) || Object.entries(ex).some(([k, v]) => !EX.includes(k) || typeof v !== "boolean"));
    if (typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((k) => k !== "native" && k !== "extras") || (m.native !== undefined && typeof m.native !== "boolean") || badExtras) {
      throw new ToolError("INVALID_FILTER", { field: "settings.marca", hint: "{native: true | false, extras: {avisos, atajos, capturas, prueba: true | false}}" });
    }
  }
  if (next.team !== undefined) {
    const team = next.team as { idle_minutes?: unknown };
    if (typeof team !== "object" || team === null || Array.isArray(team)) throw new ToolError("INVALID_FILTER", { field: "settings.team" });
    if (team.idle_minutes !== undefined && (!Number.isInteger(team.idle_minutes) || (team.idle_minutes as number) < 1 || (team.idle_minutes as number) > 24 * 60)) {
      throw new ToolError("INVALID_FILTER", { field: "settings.team.idle_minutes", hint: "minutes from 1 to 1440" });
    }
  }
  for (const [name, q] of Object.entries((next.quotas as Record<string, { daily?: unknown }> | undefined) ?? {})) {
    if (!Number.isInteger(q?.daily) || (q.daily as number) < 1) throw new ToolError("INVALID_FILTER", { field: `settings.quotas.${name}.daily`, hint: "a positive integer" });
  }
  return next as ProjectSettings;
}

export async function setProject(
  db: Db,
  input: { project: string; version?: number; title?: string; body?: string; rules?: string; headline?: string; settings?: Record<string, unknown> },
  ctx: Ctx,
) {
  const p = await findProject(db, input.project);
  if (input.version === undefined) throw new ToolError("VERSION_REQUIRED");
  if (input.headline !== undefined && input.headline.length > TEXT_LIMITS.headline!) {
    throw new ToolError("TOO_LARGE", { field: "headline", max: TEXT_LIMITS.headline });
  }
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const current = (await uow.get("projects", { id: p.id }))!;
    if (current.version !== input.version) throw new ToolError("STALE_VERSION", { current_version: current.version });
    const changes: Record<string, [unknown, unknown]> = {};
    if (input.title !== undefined && input.title !== current.title) changes.title = [current.title, input.title];
    if (input.body !== undefined && input.body !== current.body) changes.body = [current.body, input.body];
    if (input.rules !== undefined && input.rules !== current.rulesText) changes.rules = [current.rulesText, input.rules];
    const headline = input.headline?.trim();
    if (headline !== undefined && headline !== current.headlineNote) changes.headline = [current.headlineNote, headline];
    const settings = input.settings ? mergeSettings(current.settings, input.settings, ctx.human === true) : undefined;
    if (settings && JSON.stringify(settings) !== JSON.stringify(current.settings)) changes.settings = [current.settings, settings];
    if (!Object.keys(changes).length) return projectShape(current);
    // 2.10: an owner line in the headline only warns; it makes no blocker.
    const warnings = changes.headline ? headlineWarnings(headline) : [];
    // The version read above guards the update: no row back means it moved.
    const [u] = await uow.update(
      "projects",
      { id: p.id, version: current.version },
      {
        ...(changes.title ? { title: input.title } : {}),
        ...(changes.body ? { body: input.body } : {}),
        ...(changes.rules ? { rulesText: input.rules, rulesVersion: current.rulesVersion + 1 } : {}),
        ...(changes.headline
          ? { headlineNote: headline, headlineNoteVersion: current.headlineNoteVersion + 1, headlineNoteAt: uow.now, headlineNoteStale: false }
          : {}),
        ...(changes.settings ? { settings } : {}),
        version: current.version + 1,
        updatedAt: uow.now,
      },
    );
    if (!u) throw new ToolError("STALE_VERSION", { current_version: (await uow.get("projects", { id: p.id }))?.version });
    // PLA-I3-12: switching to the four functions makes the project's function seats in the same write.
    if (changes.settings && onFunctions(settings) && !onFunctions(current.settings)) await ensureFunctionSeats(tx, u);
    await emit("project.updated", null, { changes });
    return warnings.length ? { ...projectShape(u!), warnings } : projectShape(u!);
  });
}

// 2.11: what set_project headline writes is the note beside the generated headline (src/mcp/headline.ts).
export function headlineNoteShape(p: Project) {
  return { text: p.headlineNote, version: p.headlineNoteVersion, at: iso(p.headlineNoteAt), stale: p.headlineNoteStale };
}

function projectShape(p: Project) {
  return {
    project: p.slug,
    title: p.title,
    body: p.body,
    rules: p.rulesText,
    rules_version: p.rulesVersion,
    headline: headlineNoteShape(p),
    settings: p.settings,
    version: p.version,
  };
}

// The note describes a moment; an env change, an initiative moving or a ticket reaching Done
// after it was written makes it stale until set_project writes a new one. The generated headline never is.
export async function markHeadlineStale(tx: Q, projectId: string): Promise<void> {
  const uow = uowOf(tx);
  const p = await uow.get("projects", { id: projectId });
  if (p && p.headlineNote !== "" && !p.headlineNoteStale) await uow.update("projects", { id: projectId }, { headlineNoteStale: true });
}

// Deleting a project. Postgres used to do it from one `delete from projects`, through the foreign keys'
// ON DELETE actions; a store that is not SQL has none, so the write removes each row itself. FOREIGN_KEYS is
// every foreign key in src/db/schema.ts (the 102 Postgres had after main's migrations), and deleteProject follows them
// the way Postgres does: a cascade removes the rows pointing at a removed row, again and again down the chain
// (a task's children, a question's delegated answer), and a set null clears the pointer on a row that stays
// (an event keeps its task_key once the task is gone, an agent leaves the project's team).
type ForeignKey<T extends TableName> = { column: keyof Row<T> & string; references: TableName; onDelete: "cascade" | "set null" };

// One entry per table, so a new table does not compile until it says what deleting a project does to it.
// Every foreign key points at its table's id.
const FOREIGN_KEYS: { [T in TableName]: ForeignKey<T>[] } = {
  projects: [],
  agentTokens: [],
  keyCounters: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  taskAliases: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  decisions: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "set null" },
    { column: "docId", references: "docs", onDelete: "set null" },
  ],
  decisionSupersessions: [
    { column: "decisionId", references: "decisions", onDelete: "cascade" },
    { column: "supersedesId", references: "decisions", onDelete: "cascade" },
  ],
  tasks: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "parentId", references: "tasks", onDelete: "cascade" },
    { column: "ownerAgent", references: "agents", onDelete: "set null" },
    { column: "goalId", references: "goals", onDelete: "set null" },
  ],
  taskBlockers: [
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "blockerId", references: "tasks", onDelete: "cascade" },
  ],
  docs: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  questions: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "decisionId", references: "decisions", onDelete: "set null" },
  ],
  delegatedAnswers: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "questionId", references: "questions", onDelete: "cascade" },
  ],
  results: [{ column: "taskId", references: "tasks", onDelete: "cascade" }],
  checks: [
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "evidenceId", references: "results", onDelete: "set null" },
  ],
  sequences: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  sequenceReservations: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "set null" },
  ],
  envStates: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  envCommits: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  blockers: [{ column: "taskId", references: "tasks", onDelete: "cascade" }],
  projectMetrics: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  branches: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "ownerTaskId", references: "tasks", onDelete: "set null" },
  ],
  resources: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  quotaUsage: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  footprints: [
    { column: "projectId", references: "projects", onDelete: "set null" },
    { column: "taskId", references: "tasks", onDelete: "set null" },
  ],
  pullRequests: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "set null" },
  ],
  auditRuns: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  releases: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  pollState: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  machineState: [],
  pushSubscriptions: [],
  writeRequests: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  events: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "set null" },
  ],
  // PLA-I3-3: a project's domain events go with it.
  domainEvents: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  digestReads: [],
  agents: [
    { column: "reportsTo", references: "agents", onDelete: "set null" },
    { column: "projectId", references: "projects", onDelete: "set null" },
  ],
  goals: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "parentId", references: "goals", onDelete: "cascade" },
  ],
  taskComments: [{ column: "taskId", references: "tasks", onDelete: "cascade" }],
  routineRuns: [],
  tokenUsage: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  heartbeatRuns: [{ column: "agentId", references: "agents", onDelete: "cascade" }],
  runnerSettings: [],
  agentRuns: [
    { column: "agentId", references: "agents", onDelete: "cascade" },
    { column: "projectId", references: "projects", onDelete: "cascade" },
  ],
  agentSessions: [
    { column: "agentId", references: "agents", onDelete: "cascade" },
    { column: "projectId", references: "projects", onDelete: "cascade" },
  ],
  planReadings: [],
  threads: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  threadMessages: [
    { column: "threadId", references: "threads", onDelete: "cascade" },
    { column: "questionId", references: "questions", onDelete: "set null" },
  ],
  runLocks: [{ column: "runId", references: "agentRuns", onDelete: "cascade" }],
  runnerReservations: [],
  runnerWorkers: [],
  captureStills: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "set null" },
  ],
  qaLanes: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  taskImages: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  ideaFrames: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  consultas: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "set null" },
  ],
  morningBriefs: [],
  briefPlanRequests: [{ column: "briefId", references: "morningBriefs", onDelete: "cascade" }],
  briefActions: [{ column: "briefId", references: "morningBriefs", onDelete: "cascade" }],
  briefChecks: [],
  briefRuns: [],
  briefSettings: [],
  ownerProfile: [],
  installState: [],
  skills: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "cascade" },
  ],
  skillVersions: [{ column: "skillId", references: "skills", onDelete: "cascade" }],
  skillTrials: [
    { column: "skillId", references: "skills", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "cascade" },
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "beforeRunId", references: "agentRuns", onDelete: "set null" },
    { column: "runId", references: "agentRuns", onDelete: "set null" },
  ],
  feedbackEvents: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "set null" },
  ],
  lessons: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "cascade" },
    { column: "feedbackId", references: "feedbackEvents", onDelete: "set null" },
    { column: "conflictsWith", references: "lessons", onDelete: "set null" },
  ],
  lessonVersions: [{ column: "lessonId", references: "lessons", onDelete: "cascade" }],
  runKnowledge: [{ column: "runId", references: "agentRuns", onDelete: "cascade" }],
  lessonRepeats: [
    { column: "lessonId", references: "lessons", onDelete: "cascade" },
    { column: "feedbackId", references: "feedbackEvents", onDelete: "set null" },
  ],
  agentReferences: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "cascade" },
  ],
  agentReferenceUses: [
    { column: "referenceId", references: "agentReferences", onDelete: "cascade" },
    { column: "runId", references: "agentRuns", onDelete: "cascade" },
  ],
  projectLogos: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  camino: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  caminoHistory: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  puestos: [],
  seatProposals: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "set null" },
  ],
  teamTemplates: [],
  teamAdoptions: [{ column: "projectId", references: "projects", onDelete: "cascade" }],
  companyTransfers: [],
  maquinaCopias: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "initiativeId", references: "tasks", onDelete: "set null" },
  ],
  // PLA-I75: Conexiones.
  agentConnections: [{ column: "agentId", references: "agents", onDelete: "cascade" }],
  connectionRequests: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "agentId", references: "agents", onDelete: "cascade" },
  ],
  // PLA-I3-8 (El mundo): a ticket's behaviours, hidden scenarios and results go with it.
  behaviours: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  scenarios: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "behaviourId", references: "behaviours", onDelete: "cascade" },
  ],
  scenarioResults: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "scenarioId", references: "scenarios", onDelete: "cascade" },
  ],
  // PLA-I3-10 (Video de prueba): a behaviour's clips go with their ticket, behaviour, scenario and cited results.
  scenarioClips: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "behaviourId", references: "behaviours", onDelete: "cascade" },
    { column: "scenarioId", references: "scenarios", onDelete: "cascade" },
    { column: "oldResultId", references: "scenarioResults", onDelete: "cascade" },
    { column: "newResultId", references: "scenarioResults", onDelete: "cascade" },
  ],
  // PLA-I3-9 (Tu uso es la ley): a ticket's walks, their replays and repairs go with it, and with their behaviour.
  walks: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "behaviourId", references: "behaviours", onDelete: "cascade" },
  ],
  walkReplays: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "walkId", references: "walks", onDelete: "cascade" },
  ],
  walkRepairs: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "walkId", references: "walks", onDelete: "cascade" },
  ],
  // PLA-I3-15: the changes Plania landed under «Solo si falla» go with their project and ticket.
  levelLandings: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  // PLA-I3-13 (Tres borradores): an idea's sketch rounds, their sketches and its «Qué va a pasar» records go with it.
  sketchRounds: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  sketches: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "roundId", references: "sketchRounds", onDelete: "cascade" },
  ],
  whatHappens: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  // PLA-I3-16: «Pensarlo mejor»'s uses and their runs go with their project and ticket.
  deliberations: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  deliberationRuns: [
    { column: "deliberationId", references: "deliberations", onDelete: "cascade" },
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  // PLA-I3-14: a project's night missions go with it and with their ticket.
  nightMissions: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
  ],
  // PLA-I3-19: simulated users go with their project and their part (a ticket or initiative, or a goal); their results
  // go with them.
  simulatedUsers: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "taskId", references: "tasks", onDelete: "cascade" },
    { column: "goalId", references: "goals", onDelete: "cascade" },
  ],
  simulatedUserResults: [
    { column: "projectId", references: "projects", onDelete: "cascade" },
    { column: "userId", references: "simulatedUsers", onDelete: "cascade" },
  ],
};

type AnyKey = { column: string; references: TableName; onDelete: "cascade" | "set null" };
const keysOf = (table: TableName) => FOREIGN_KEYS[table] as AnyKey[];
const TABLES = Object.keys(FOREIGN_KEYS) as TableName[];
// The tables some foreign key points at: the only ones whose removed ids reach further.
const REFERENCED = TABLES.filter((t) => TABLES.some((c) => keysOf(c).some((k) => k.references === t)));

// Children before parents: a table comes before every other table it points at, so no delete ever leaves
// Postgres a row to cascade or null on its own (that change would miss the write set). Fixed at load; a cycle
// between tables stops the server here instead of deleting in a wrong order.
const DELETE_ORDER: TableName[] = (() => {
  const order: TableName[] = [];
  const state = new Map<TableName, "visiting" | "done">();
  const visit = (t: TableName) => {
    if (state.get(t) === "done") return;
    if (state.get(t) === "visiting") throw new Error(`deleteProject: foreign keys loop through ${t}`);
    state.set(t, "visiting");
    // Every table pointing at t goes first.
    for (const c of TABLES) if (c !== t && keysOf(c).some((k) => k.references === t)) visit(c);
    state.set(t, "done");
    order.push(t);
  };
  for (const t of TABLES) visit(t);
  return order;
})();

// The port's calls with a column chosen at run time. FOREIGN_KEYS already ties each column to its table.
type Loose = {
  find(table: TableName, where: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  update(table: TableName, where: Record<string, unknown>, patch: Record<string, unknown>): Promise<unknown[]>;
  delete(table: TableName, where: Record<string, unknown>): Promise<unknown[]>;
};

/**
 * Removes a project and every row its foreign keys would have taken with it, and clears the pointers they
 * would have set to null, all through the unit of work. Nothing is left for a cascade to do, so every change
 * is in the write set.
 */
export async function deleteProject(uow: UnitOfWork, projectId: string): Promise<void> {
  const store = uow as unknown as Loose;
  // 1. The ids the cascade reaches in every table that others point at, until a pass finds nothing new.
  const gone = new Map<TableName, Set<string>>(REFERENCED.map((t) => [t, new Set<string>()]));
  gone.get("projects")!.add(projectId);
  for (let grew = true; grew; ) {
    grew = false;
    for (const table of REFERENCED) {
      const ids = gone.get(table)!;
      for (const k of keysOf(table)) {
        const parents = gone.get(k.references)!;
        if (k.onDelete !== "cascade" || !parents.size) continue;
        for (const row of await store.find(table, { [k.column]: [...parents] })) {
          const id = row.id as string;
          if (!ids.has(id)) {
            ids.add(id);
            grew = true;
          }
        }
      }
    }
  }
  // 2. Table by table, children first: delete what a cascade would, then clear what a set null would on the
  // rows that stay. A table's own parent column goes first (a task under a removed task, at any depth), so the
  // rows deleted by its other columns have no children left.
  for (const table of DELETE_ORDER) {
    if (table === "projects") continue;
    const keys = keysOf(table);
    const ordered = [...keys.filter((k) => k.references === table), ...keys.filter((k) => k.references !== table)];
    for (const k of ordered) {
      const parents = gone.get(k.references)!;
      if (k.onDelete === "cascade" && parents.size) await store.delete(table, { [k.column]: [...parents] });
    }
    for (const k of ordered) {
      const parents = gone.get(k.references)!;
      if (k.onDelete === "set null" && parents.size) await store.update(table, { [k.column]: [...parents] }, { [k.column]: null });
    }
  }
  await uow.delete("projects", { id: projectId });
}
