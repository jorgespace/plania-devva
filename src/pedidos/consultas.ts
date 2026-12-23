// PLA-I57-1: Preguntar en Pedir. The owner asks something about a project and gets an answer, with nothing created:
// no idea, no ticket, nothing in the tube or on the board.
//   askConsulta     keeps the question (consultas) and queues the project's PO for a read-only run. The run's summary
//                   carries «[pregunta] [consulta <id>]»: the runner then works in the project's own checkout under
//                   CONSULTA_DENY_RULES, skips skill packs and does not keep the session (src/runner/runner.ts).
//   retryConsultas  a PO that was busy when the question came gets it queued again on the next heartbeat tick.
//   answerConsulta  the PO's answer (MCP answer_consulta): short answer, why, file sources, branch and commit, how sure,
//                   and the fix as request text when there is something to fix.
//   listConsultas   the project's questions for the side page, each with its state and what the PO read so far
//                   (from the run's stream log).
import { runActor } from "../runner/run-actor.js";
import { readFileSync } from "node:fs";
import { defineWords, ownerIn, say } from "../words.js";
import { installLanguage } from "../language.js";

// PLA-I2-10: what the owner reads of a question's run and its answer, in the install's language (Spanish unchanged).
export const CONSULTA_WORDS = defineWords({
  es: {
    opened: (f: string) => `Abrió ${f}`,
    searched: (q: string, where: string | null) => `Buscó «${q}»${where ? ` en ${where}` : ""}`,
    globbed: (q: string) => `Buscó archivos ${q}`,
    ran: (c: string) => `Corrió ${c}`,
    missing: " (no existe)",
    from: (q: string) => `Viene de una pregunta a Plania: «${q}»`,
    poAnswer: (a: string) => `Respuesta del PO: ${a}`,
    where: (s: string) => `Dónde: ${s}`,
    readOn: (b: string, c: string | null) => `Leído en ${b}${c ? ` @ ${c}` : ""}.`,
    reason: (owner: string) => `${owner} pregunta algo del proyecto; contesta con answer_consulta`,
    // PLA-I82-9: a data question Preguntar could not count.
    calculate: "¿Quieres que lo calcule? Pídelo como pedido.",
    calculateRequest: (q: string) => `Calcula y dime: ${q}`,
    // Words that make a question ask for a number from the data (both languages always apply).
    dataQuestion: ["cuántos", "cuántas", "cuantos", "cuantas", "qué porcentaje", "que porcentaje", "promedio", "en total", "total de", "suma de"],
  },
  en: {
    opened: (f: string) => `Opened ${f}`,
    searched: (q: string, where: string | null) => `Searched «${q}»${where ? ` in ${where}` : ""}`,
    globbed: (q: string) => `Looked for files ${q}`,
    ran: (c: string) => `Ran ${c}`,
    missing: " (does not exist)",
    from: (q: string) => `Comes from a question to Plania: «${q}»`,
    poAnswer: (a: string) => `The PO's answer: ${a}`,
    where: (s: string) => `Where: ${s}`,
    readOn: (b: string, c: string | null) => `Read on ${b}${c ? ` @ ${c}` : ""}.`,
    reason: (owner: string) => `${owner} asks something about the project; answer with answer_consulta`,
    calculate: "Want it calculated? Ask for it as a request.",
    calculateRequest: (q: string) => `Calculate and tell me: ${q}`,
    dataQuestion: ["how many", "how much", "what percentage", "average", "in total", "total of", "sum of"],
  },
});
import { ownerLanguage } from "../runner/owner-language.js";
import path from "node:path";
import type { Db } from "../db/client.js";
import type { Agent, Consulta, ConsultaAnswer } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { ToolError } from "../mcp/errors.js";
import { PREGUNTA_MARK } from "../captures/preguntas.js";
import { enqueueWake } from "../runner/events.js";
import { writeVia } from "../runner/limits.js";
import { isSessionOf } from "../runner/run-session.js";
import { readerOf, uowOf } from "../store/port.js";
import { gt } from "../store/types.js";
import { heldText, type HeldCode } from "../runner/admission.js";
import { ownerName } from "../owner.js";

export const CONSULTA_RE = /\[consulta ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/;
export const consultaIdOf = (summary: string | null | undefined): string | null => CONSULTA_RE.exec(summary ?? "")?.[1] ?? null;
// The run's reason keeps its markers (PREGUNTA_MARK, [consulta <id>]); the sentence after them follows the language.
export const consultaReason = (id: string) => {
  const lang = installLanguage();
  return `${PREGUNTA_MARK} [consulta ${id}] ${say(CONSULTA_WORDS, lang).reason(ownerIn(lang, undefined, { capital: true }))}`;
};
const RETRY_HOURS = 6;

export type ConsultaWake = "queued" | "busy" | "off";

async function queue(db: Q, c: Pick<Consulta, "id">, po: Agent, project: { id: string; slug: string }, ideaKey: string | null = null): Promise<ConsultaWake> {
  const reason = ideaKey ? ideaConsultaReason(c.id, ideaKey) : consultaReason(c.id);
  const w = await enqueueWake(db, { agent: po, project, taskKey: null, reason, trigger: "consulta", consultaId: c.id });
  if (w.kind === "queued") {
    await writeVia(db, (uow) => uow.update("consultas", { id: c.id }, { runId: w.runId }), project.id);
    return "queued";
  }
  return w.reason === "coalesced" ? "busy" : "off";
}

export async function askConsulta(db: Db, project: { id: string; slug: string }, po: Agent, text: string): Promise<{ id: string; wake: ConsultaWake }> {
  const q = text.trim();
  const row = await writeVia(db, (uow) => uow.insert("consultas", { projectId: project.id, agentId: po.id, text: q }), project.id);
  return { id: row.id, wake: await queue(db, row, po, project) };
}

// Questions whose PO was busy (no run yet) get queued again; one that waited more than RETRY_HOURS is left alone.
export async function retryConsultas(db: Db, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - RETRY_HOURS * 3_600_000);
  const r = readerOf(db);
  const rows = await r.find("consultas", { runId: null, answer: null, askedAt: gt(since) });
  let queued = 0;
  for (const c of rows) {
    if (!c.agentId) continue;
    const p = await r.get("projects", { id: c.projectId });
    if (!p) continue;
    const po = await r.get("agents", { id: c.agentId });
    // PLA-I102-4: a question about an idea is queued again with its idea's marker (Research's prompt reads it).
    if (po && (await queue(db, c, po, { id: p.id, slug: p.slug }, await ideaKeyOfConsulta(db, c.id))) === "queued") queued++;
  }
  return queued;
}

// ---- PLA-I102-4 (Sigue investigando): a question about one idea, for the project's Research seat
// The owner asks from the idea's desk (src/api/idea-investigar.ts). The question is a consulta like Preguntar's, kept
// for the Research seat; the event IDEA_CONSULTA ties it to the idea (no column: the consultas table is unchanged), and
// the run's reason carries «[idea <KEY>]» so the runner gives it Research's question prompt (ideaConsultaPrompt) and
// admission holds it while the seat or a stage run on that idea is busy (src/runner/runner.ts admit). It is read-only
// like any consulta (CONSULTA_DENY_RULES), never moves the idea's stage, and answers through answer_consulta.
export const IDEA_CONSULTA = "idea.consulta";
const IDEA_MARK_RE = /\[idea ([A-Za-z0-9][A-Za-z0-9_-]{0,63})\]/;
export const ideaKeyOfReason = (reason: string | null | undefined): string | null => IDEA_MARK_RE.exec(reason ?? "")?.[1] ?? null;
export const ideaConsultaReason = (id: string, key: string): string => `${consultaReason(id)} [idea ${key}]`;

/** The idea a consulta asks about (null: a Preguntar question about the project). */
export async function ideaKeyOfConsulta(db: Q, id: string): Promise<string | null> {
  const row = (await readerOf(db).find("events", { type: IDEA_CONSULTA })).find((e) => e.payload?.consulta_id === id);
  return row?.taskKey ?? null;
}

/** Keeps the question for the Research seat, ties it to the idea (one event) and queues the seat's read-only run.
 *  Runs inside the caller's writeTx. */
export async function askIdeaConsulta(
  tx: Q,
  emit: (type: string, task: { id: string; key: string } | null, payload?: Record<string, unknown>) => Promise<void>,
  project: { id: string; slug: string },
  seat: Agent,
  idea: { id: string; key: string },
  text: string,
): Promise<{ id: string; wake: ConsultaWake }> {
  const q = text.trim();
  const row = await uowOf(tx).insert("consultas", { projectId: project.id, agentId: seat.id, text: q });
  await emit(IDEA_CONSULTA, idea, { consulta_id: row.id, question: q.slice(0, 500), seat: seat.slug });
  return { id: row.id, wake: await queue(tx, row, seat, project, idea.key) };
}

// Research's prompt for one question about an idea. The role prompt still goes first.
export function ideaConsultaPrompt(input: {
  agent: string;
  project: { slug: string; title: string };
  idea: { key: string; title: string };
  consulta: Pick<Consulta, "id" | "text">;
  cwd: string;
  sessionId: string;
}): string {
  return [
    `You are ${input.agent}, Research on project ${input.project.slug} (${input.project.title}), woken by the Plania runner to answer one question from ${ownerName("en")} about the idea ${input.idea.key} («${input.idea.title}»). Nothing else.`,
    `Their question (consulta ${input.consulta.id}):`,
    `«${input.consulta.text}»`,
    `First read the idea: get_task {project: "${input.project.slug}", key: "${input.idea.key}"} and its docs (get_doc: Idea, Research, Design when they exist), including the assumptions its stages delivered.`,
    `Then find the answer: the web, and the project's code in ${input.cwd} when the question is about the app. This run is read-only: you may read files and search, and use read-only git. You may not edit, commit, push, install or run the app.`,
    "Change nothing in Plania: do not call start, set_task, attach_doc, deliver_stage, ask, add_decision, comment or thread_post, and do not move the idea's stage. The idea keeps going as it was.",
    "Answer in the language of their question, in plain words for someone who is not a programmer: short is the answer in two sentences at most; why holds up to four reasons, one or two sentences each, with no file paths or code.",
    "If your answer contradicts one of the idea's assumptions (what its stages took for granted), say so plainly in short or the first reason: which assumption, and what you found instead.",
    "Every place you relied on goes in links, one line each saying what it is, with its url when it is a web page (http or https). Say in sure whether you saw it (seen) or are inferring (guess).",
    `Finish with exactly one call: answer_consulta {project: "${input.project.slug}", id: "${input.consulta.id}", short, why, links [{line, url}], sure} with ${runActor(input.sessionId)}. Then stop.`,
  ].join("\n");
}

// What the run is told. The role prompt still goes first; this replaces the ticket prompt.
export function consultaPrompt(input: {
  agent: string;
  project: { slug: string; title: string };
  consulta: Pick<Consulta, "id" | "text">;
  cwd: string;
  sessionId: string;
  /** PLA-66: the read copy the run is in (origin/sandbox just fetched), or why it fell back to the owner's checkout. */
  copy?: { branch: string | null; commit: string | null; fallback?: string } | null;
}): string {
  const where = input.copy?.branch
    ? `You are in a read-only copy of the project at origin/${input.copy.branch} ${input.copy.commit ?? ""}, fetched just now: ${input.cwd}. In answer_consulta, branch is "${input.copy.branch}" and commit is "${input.copy.commit ?? ""}" unless you read another branch. This run is read-only: you may read and search files and use read-only git (git status, git log, git show, git diff, git for-each-ref). You may not edit, commit, push, install or run the app, and you start no work in Plania.`
    : `You are in the project's own checkout: ${input.cwd}.${input.copy?.fallback ? ` A fresh copy could not be made (${input.copy.fallback}), so this checkout may be behind origin; check with git log -1 --format=%cd and say how old it is.` : ""} This run is read-only: you may read and search files and use read-only git (git status, git log, git show, git diff, git for-each-ref). You may not edit, commit, push, install or run the app, and you start no work in Plania.`;
  return [
    `You are ${input.agent}, the product owner of project ${input.project.slug} (${input.project.title}), woken by the Plania runner to answer one question from ${ownerName("en")}. Nothing else.`, // PLA-I2-14: the display name
    `Their question (consulta ${input.consulta.id}):`,
    `«${input.consulta.text}»`,
    where,
    "First see which branch is checked out and its commit (git rev-parse --abbrev-ref HEAD; git rev-parse --short HEAD). If what they ask about is not on that branch, look for it on the open branches (git for-each-ref refs/heads refs/remotes, then git show <branch>:<path>) and say which branch you read.",
    "Answer in the language of their question, in plain words: one short answer (two sentences at most), then the reasons (up to four, one or two sentences each). They are not a programmer: short and why carry no file paths, code, SQL or column types; every file you rely on goes in sources with its line. Say whether you saw it in the code or are guessing, and that you did not try it live. If knowing for sure needs running the app, say so instead of guessing.",
    // PLA-I82-9: the safe option. Preguntar queries no database, so a number from the data is a request, not a guess.
    "If they ask for a number from the app's data (how many, totals, averages), you cannot query any database: say in one plain sentence what the app records that would give it, and leave the number out. Plania adds the next step for them.",
    `If there is something to fix, write it as a request they could send to the team (fix: one or two sentences in ${ownerLanguage()}, naming the branch when it is not main). Otherwise leave fix out. Never start the fix.`,
    `Finish with exactly one call: answer_consulta {project: "${input.project.slug}", id: "${input.consulta.id}", short, why, sources [{path, line}], branch, commit, sure ("seen" or "guess"), fix?} with ${runActor(input.sessionId)}. Paths are relative to the repo root; a file you looked for that does not exist goes in sources with missing true. Then stop.`,
  ].join("\n");
}

const clean = (s: unknown, max: number): string => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// PLA-I82-9 (guided test 4): «¿Cuántas … se registraron en noviembre por sucursal?» came back with no number, file
// paths, DISTINCT and timestamptz. Preguntar reads code only (the safe option: no query on any database), so a data
// question it cannot count gets a plain next step and a ready request to calculate it; the owner's text keeps no file
// paths, code or SQL words (where it read stays in sources, behind the trail).
const DATA_QUESTION = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[...CONSULTA_WORDS.es.dataQuestion, ...CONSULTA_WORDS.en.dataQuestion].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`,
  "iu",
);
export const isDataQuestion = (text: string): boolean => DATA_QUESTION.test(text);
const PATH = /(?:\.{0,2}\/)?(?:[\w@.-]+\/)+[\w@.[\]-]+\.\w{1,5}(?::\d+(?:-\d+)?)?|(?:\.{0,2}\/)?(?:[\w@.-]+\/){2,}[\w@.[\]-]+|\b[\w-]+\.(?:tsx?|jsx?|mjs|sql|json|md|py|prisma|css|ya?ml)(?::\d+(?:-\d+)?)?\b/g;
const SQL_WORDS = /\b(?:SELECT|DISTINCT|COUNT\(\*?\)|GROUP BY|ORDER BY|WHERE|JOIN|timestamptz|timestamp|varchar|jsonb|uuid|bigint|null)\b/g;
export function ownerText(s: string): string {
  return s
    .replace(/`([^`]*)`/g, (_, inner: string) => (/^[\p{L}\s]{1,40}$/u.test(inner) ? inner : ""))
    .replace(PATH, "")
    .replace(SQL_WORDS, "")
    .replace(/\(\s*[,;:]?\s*\)/g, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export type AnswerInput = {
  project: string;
  id: string;
  short: string;
  why?: string[];
  sources?: { path: string; line?: number | null; missing?: boolean }[];
  branch?: string | null;
  commit?: string | null;
  sure?: "seen" | "guess";
  fix?: string | null;
  // PLA-I102-4: where a Research answer comes from, one line each, with its web address when it has one.
  links?: { line: string; url?: string | null }[];
};

// PLA-I102-4: a link's address is kept only when it is a plain http(s) URL; anything else keeps its line alone.
export const cleanUrl = (u: unknown): string | null => {
  const s = String(u ?? "").trim();
  if (!s || s.length > 500 || !/^https?:\/\//i.test(s)) return null;
  try {
    const url = new URL(s);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

// Who may answer: the PO the question woke, named by its slug or roster name, or the run it was queued for (the
// runner's token is shared, so its run session «run-<first 8 of the run id>» is what proves it).
export async function answerConsulta(db: Db, input: AnswerInput, who: { agent: string; session_id?: string | null }): Promise<{ id: string; answered_at: string }> {
  const agentSlug = who.agent;
  const r = readerOf(db);
  const p = input.project == null ? undefined : await r.get("projects", { slug: input.project });
  if (!p) throw new ToolError("PROJECT_NOT_FOUND", { project: input.project });
  if (!/^[0-9a-f-]{36}$/.test(input.id)) throw new ToolError("CONSULTA_NOT_FOUND", { consulta: input.id });
  const c = await r.get("consultas", { id: input.id, projectId: p.id });
  if (!c) throw new ToolError("CONSULTA_NOT_FOUND", { consulta: input.id });
  const po = c.agentId ? await r.get("agents", { id: c.agentId }) : undefined;
  const ownRun = !!c.runId && isSessionOf(who.session_id, c.runId);
  if (!po || !(ownRun || po.slug === agentSlug || po.name === agentSlug)) throw new ToolError("CONSULTA_FORBIDDEN", { consulta: input.id, agent: agentSlug });
  let short = ownerText(clean(input.short, 600));
  if (!short) throw new ToolError("INVALID_FILTER", { field: "short", hint: "the answer is empty" });
  // PLA-I82-9: a data question answered without a number ends with a plain next step and a request to calculate it.
  const words = say(CONSULTA_WORDS, installLanguage());
  // PLA-I102-4: a question about an idea is Research's; the Preguntar data-question next step is not offered there.
  const aboutIdea = (await ideaKeyOfConsulta(db, c.id)) !== null;
  const counted = !aboutIdea && isDataQuestion(c.text) && !/\d/.test(short);
  if (counted) short = `${short.replace(/[.\s]*$/, ".")} ${words.calculate}`;
  let fix = ownerText(clean(input.fix, 1200)) || null;
  if (counted && !fix) fix = words.calculateRequest(c.text.trim().slice(0, 600));
  const answer: ConsultaAnswer = {
    short,
    why: (input.why ?? []).map((w) => ownerText(String(w ?? "").trim().slice(0, 700))).filter(Boolean).slice(0, 6),
    sources: (input.sources ?? [])
      .map((s) => ({ path: clean(s.path, 200), line: typeof s.line === "number" && s.line > 0 ? Math.floor(s.line) : null, missing: s.missing === true }))
      .filter((s) => s.path)
      .slice(0, 12),
    branch: clean(input.branch, 120) || null,
    commit: clean(input.commit, 40) || null,
    sure: input.sure === "seen" ? "seen" : "guess",
    tried: false,
    fix,
    by: po.slug,
  };
  const links = (input.links ?? [])
    .map((l) => ({ line: clean(l?.line, 300), url: cleanUrl(l?.url) }))
    .filter((l) => l.line)
    .slice(0, 8);
  if (links.length) answer.links = links;
  const at = await writeVia(
    db,
    async (uow) => {
      await uow.update("consultas", { id: c.id }, { answer, answeredAt: uow.now });
      return uow.now;
    },
    p.id,
  );
  return { id: c.id, answered_at: at.toISOString() };
}

// ---- What the side page reads

export type ConsultaState = "cola" | "leyendo" | "lista" | "sin_respuesta";
export type ConsultaView = {
  id: string;
  text: string;
  asked_at: string;
  state: ConsultaState;
  trail: string[];
  started_at: string | null;
  answered_at: string | null;
  answer: ConsultaAnswer | null;
  /** PLA-69: why a queued question waits (the runner's hold, in the screen's words); null when nothing holds it. */
  held: string | null;
};

// One line per thing the run looked at, from the stream-json log (assistant tool_use blocks). Missing or unreadable
// logs give an empty trail.
export function trailOf(logText: string, cwd: string | null): string[] {
  const out: string[] = [];
  const rel = (p: unknown) => {
    const s = String(p ?? "");
    return cwd && s.startsWith(cwd) ? path.relative(cwd, s).split(path.sep).join("/") || "." : s;
  };
  for (const line of logText.split("\n")) {
    if (!line.includes('"tool_use"')) continue;
    let m: { type?: string; message?: { content?: { type?: string; name?: string; input?: Record<string, unknown> }[] } };
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.type !== "assistant") continue;
    for (const b of m.message?.content ?? []) {
      if (b.type !== "tool_use") continue;
      const i = b.input ?? {};
      const w = say(CONSULTA_WORDS);
      if (b.name === "Read") out.push(w.opened(rel(i.file_path)));
      else if (b.name === "Grep") out.push(w.searched(clean(i.pattern, 60), i.path ? rel(i.path) : null));
      else if (b.name === "Glob") out.push(w.globbed(clean(i.pattern, 60)));
      else if (b.name === "Bash") out.push(w.ran(clean(i.command, 70)));
    }
  }
  return out.slice(-14);
}

function readTrail(logPath: string | null, cwd: string | null): string[] {
  if (!logPath) return [];
  try {
    return trailOf(readFileSync(logPath, "utf8"), cwd);
  } catch {
    return [];
  }
}

export async function listConsultas(db: Db, projectId: string, limit = 20): Promise<ConsultaView[]> {
  const r = readerOf(db);
  // PLA-I102-4: Preguntar's list leaves out the questions about one idea (they live on that idea's desk).
  const aboutIdeas = new Set((await r.find("events", { projectId, type: IDEA_CONSULTA })).map((e) => e.payload?.consulta_id));
  const rows = (await r.find("consultas", { projectId }, { orderBy: [{ column: "askedAt", desc: true }] })).filter((c) => !aboutIdeas.has(c.id)).slice(0, limit);
  return viewsOf(db, rows);
}

/** PLA-I102-4: the questions about one idea, newest first. */
export async function listIdeaConsultas(db: Db, projectId: string, ideaKey: string, limit = 30): Promise<ConsultaView[]> {
  const r = readerOf(db);
  const wanted = (await r.find("events", { projectId, type: IDEA_CONSULTA, taskKey: ideaKey }))
    .map((e) => e.payload?.consulta_id)
    .filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x));
  if (!wanted.length) return [];
  return viewsOf(db, await r.find("consultas", { projectId, id: wanted }, { orderBy: [{ column: "askedAt", desc: true }], limit }));
}

async function viewsOf(db: Db, rows: Consulta[]): Promise<ConsultaView[]> {
  const runIds = rows.map((r) => r.runId).filter((x): x is string => !!x);
  const runs = runIds.length ? await readerOf(db).find("agentRuns", { id: runIds }) : [];
  const byId = new Map(runs.map((r) => [r.id, r]));
  return rows.map((c, i) => {
    const run = c.runId ? byId.get(c.runId) : undefined;
    // PLA-69: queued is still in line (it said «Leyendo» while the machine held it); only a started run reads.
    const state: ConsultaState = c.answer ? "lista" : !run || run.status === "queued" ? "cola" : run.status === "running" || run.status === "starting" ? "leyendo" : "sin_respuesta";
    const held = state === "cola" && run?.heldCode ? heldText(run.heldCode as HeldCode) : null;
    // Only the newest few carry their trail: it is read from a log file each time.
    const trail = run && i < 5 ? readTrail(run.logPath, run.cwd) : [];
    return {
      id: c.id,
      text: c.text,
      asked_at: c.askedAt.toISOString(),
      state,
      trail,
      started_at: run?.startedAt?.toISOString() ?? null,
      answered_at: c.answeredAt?.toISOString() ?? null,
      answer: c.answer ?? null,
      held,
    };
  });
}

// PLA-I57-1: «Pedirlo» carries the answer into the new idea or ticket, so nobody has to find it again.
export async function answerNote(db: Db, projectId: string, id: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const c = await readerOf(db).get("consultas", { id, projectId });
  if (!c?.answer) return null;
  const a = c.answer;
  const w = say(CONSULTA_WORDS);
  const src = a.sources.map((s) => `${s.path}${s.line ? `:${s.line}` : ""}${s.missing ? w.missing : ""}`).join(", ");
  return [
    w.from(c.text.slice(0, 300)),
    w.poAnswer(a.short),
    ...a.why.map((x) => `- ${x}`),
    src ? w.where(src) : "",
    a.branch ? w.readOn(a.branch, a.commit ?? null) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function consultaById(db: Db, id: string): Promise<Consulta | null> {
  if (id == null) return null;
  return (await readerOf(db).get("consultas", { id })) ?? null;
}
