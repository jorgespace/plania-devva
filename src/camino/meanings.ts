// PLA-I89-5: «an agent fills the gaps once» (pinned on PLA-I78). A workflow step's meaning comes from Plania (owner or
// agent), the YAML comment, the script's header or a known command; the steps with none read «sin explicar todavía».
// The owner presses «Pedir a un agente» on that workflow's row (Camino › Pruebas): askMeanings keeps the steps asked
// for in camino.config.meanings_asked[path] and queues the project's PO with the marker «[pasos <path>]». The run
// reads the file in the repo and answers with explain_steps (src/mcp/camino-meanings.ts): only that run or agent, only
// the steps asked for, never over a meaning the owner wrote, and once: the ask is answered by that call. Nothing goes
// into the repo. The owner can change any of them afterwards (it then reads «escrito por ti»).
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { findProject } from "../mcp/queries.js";
import { projectPo } from "../api/company-actions.js";
import { enqueueWake } from "../runner/events.js";
import { writeVia } from "../runner/limits.js";
import { ownerLanguage } from "../runner/owner-language.js";
import { isSessionOf } from "../runner/run-session.js";
import { addHistory, caminoRow, saveCaminoConfig } from "./store.js";
import { caminoSay } from "./words.js";
import type { Agent } from "../db/schema.js";
import type { CaminoConfig, MeaningsAsk, StepMeaning } from "./types.js";

/** A workflow file Camino reads (the step ids start with it). */
export const WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/;
export const MAX_ASK_STEPS = 60;
/** An ask still unanswered after this long no longer holds the button: the owner may ask again. */
export const ASK_STALE_MS = 30 * 60_000;
export const PASOS_MARK = "[pasos";

export type MeaningsWake = (db: Db, input: { agent: Agent | null; project: { id: string; slug: string }; reason: string }) => Promise<{ runId: string | null; why?: string }>;
const realWake: MeaningsWake = async (db, input) => {
  const w = await enqueueWake(db, { agent: input.agent, project: input.project, taskKey: null, reason: input.reason, trigger: "event" });
  return w.kind === "queued" ? { runId: w.runId } : { runId: w.existingRunId ?? null, why: w.reason };
};

export const askReason = (path: string, n: number, language = ownerLanguage()): string =>
  `${PASOS_MARK} ${path}] The owner asked what ${n} step(s) of the workflow ${path} check. Call explain_steps {project, path} to get the step ids, read that file in the repo, then call explain_steps once with one plain sentence per step in ${language}. Save nothing in the repo.`;

async function writeConfig(db: Db, projectId: string, fn: (c: CaminoConfig) => CaminoConfig): Promise<void> {
  // The version moves, so a change set the owner staged on the older read is refused (STALE_VERSION) and read again
  // rather than writing its meanings map over the agent's.
  await writeVia(db, async (uow) => saveCaminoConfig(uow.sql, projectId, fn((await caminoRow(uow.sql, projectId)).config)), projectId);
}

/** True while an ask waits for its agent (the screen shows it instead of the button). */
export const openAsk = (a: MeaningsAsk | undefined, now: Date): boolean => !!a && !a.done_at && now.getTime() - Date.parse(a.at) <= ASK_STALE_MS;

/** The owner's «Pedir a un agente» for one workflow file: the steps with no meaning, as the screen lists them. */
export async function askMeanings(db: Db, p: Project, input: { path: string; ids: string[] }, deps: { wake?: MeaningsWake; now?: () => Date } = {}): Promise<MeaningsAsk> {
  const now = (deps.now ?? (() => new Date()))();
  const row = await caminoRow(db, p.id);
  const files = row.discovery?.github.ok ? row.discovery.github.workflow_files.map((f) => f.path) : [];
  if (!WORKFLOW_PATH.test(input.path) || !files.includes(input.path)) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "path" });
  const stored = row.config.meanings ?? {};
  const ids = [...new Set(input.ids)].filter((id) => id.startsWith(input.path + "#") && id.length <= 400 && !stored[id]).slice(0, MAX_ASK_STEPS);
  if (!ids.length) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "ids", reason: "nothing to explain" });
  const was = row.config.meanings_asked?.[input.path];
  if (openAsk(was, now)) return was!;
  const po = await projectPo(db, p);
  if (!po) throw new ToolError("CAMINO_NO_AGENT", { reason: "no_po" });
  const w = await (deps.wake ?? realWake)(db, { agent: po, project: { id: p.id, slug: p.slug }, reason: askReason(input.path, ids.length) });
  if (!w.runId) throw new ToolError("CAMINO_NO_AGENT", { reason: w.why ?? "no run" });
  const ask: MeaningsAsk = { at: now.toISOString(), run_id: w.runId, agent: po.slug, ids, done_at: null };
  await writeConfig(db, p.id, (c) => ({ ...c, meanings_asked: { ...(c.meanings_asked ?? {}), [input.path]: ask } }));
  return ask;
}

/** The step a stored id names, split for the agent: job and the step's name, command or action. */
const partsOf = (path: string, id: string) => {
  const [job, ...rest] = id.slice(path.length + 1).split("#");
  return { id, job: job ?? "", step: rest.join("#") };
};

export type ExplainInput = { project: string; path: string; steps?: { id: string; text: string }[] };
export type ExplainOut = { path: string; to_explain: { id: string; job: string; step: string }[] } | { path: string; written: number };

/** explain_steps: with no steps, the ids still to explain; with steps, writes them once (by: "agent"). */
export async function explainSteps(db: Db, input: ExplainInput, who: { agent: string; session_id?: string | null }, now = new Date()): Promise<ExplainOut> {
  const p = await findProject(db, input.project);
  const row = await caminoRow(db, p.id);
  const ask = row.config.meanings_asked?.[input.path];
  if (!ask) throw new ToolError("CAMINO_MEANINGS_FORBIDDEN", { path: input.path, reason: "not_asked" });
  if (!(isSessionOf(who.session_id, ask.run_id ?? "") || (who.agent && who.agent === ask.agent))) throw new ToolError("CAMINO_MEANINGS_FORBIDDEN", { path: input.path, reason: "other_agent" });
  if (ask.done_at) throw new ToolError("CAMINO_MEANINGS_FORBIDDEN", { path: input.path, reason: "answered" });
  const stored = row.config.meanings ?? {};
  if (!input.steps?.length) return { path: input.path, to_explain: ask.ids.filter((id) => !stored[id]).map((id) => partsOf(input.path, id)) };
  const asked = new Set(ask.ids);
  const strange = input.steps.find((s) => !asked.has(s.id));
  if (strange) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "steps", reason: "not asked", id: strange.id });
  const owners = input.steps.filter((s) => stored[s.id]?.by === "owner").map((s) => s.id);
  if (owners.length) throw new ToolError("CAMINO_MEANING_OWNER", { ids: owners });
  const fresh: Record<string, StepMeaning> = {};
  for (const s of input.steps) {
    const text = s.text.replace(/\s+/g, " ").trim().slice(0, 240);
    if (!text) throw new ToolError("CAMINO_CHANGE_INVALID", { field: "steps", reason: "empty text", id: s.id });
    fresh[s.id] = { text, by: "agent" };
  }
  let written = 0;
  await writeConfig(db, p.id, (c) => {
    // Read again inside the write: an owner's meaning saved meanwhile still wins.
    const cur = c.meanings ?? {};
    const keep = Object.fromEntries(Object.entries(fresh).filter(([id]) => cur[id]?.by !== "owner"));
    written = Object.keys(keep).length;
    return { ...c, meanings: { ...cur, ...keep }, meanings_asked: { ...(c.meanings_asked ?? {}), [input.path]: { ...ask, done_at: now.toISOString() } } };
  });
  await addHistory(db, p.id, { who: who.agent || "agent", label: caminoSay().agentMeanings(written, input.path), dest: "plania", undo: caminoSay().undoMeanings, detail: { kind: "meanings", path: input.path, ids: Object.keys(fresh) } });
  return { path: input.path, written };
}
