// Plania Light: buildLightSnapshot, everything one sync sends (the contract is src/lib/light-contract.ts). The rule
// is a whitelist: what is not written into the object below does not leave. Every title and line goes through
// cleanText (src/light/clean.ts); keys are Plania's (FIL-57, FIL-I3), never a row id.
//
// Where each part comes from:
//   projects, initiatives, ideas, running agents, activity: this file's own reads, each naming its columns.
//   rail, Te toca (PLA-368: decisions and the orbits' other Te toca things), the two home lines, totals: what the stream (/ceo) draws, from the same reads and the same pure
//   functions the screen uses (companyRead, streamRead, decisionsRead, laneOf, headlineOf, totalsOf), so Light shows
//   what Plania shows. Only the named fields of their results are copied out.
import type { Db } from "../db/client.js";
import { markAlone } from "../api/auto-accept.js";
import { companyRead } from "../api/company-org.js";
import { decisionsRead, type Decision } from "../api/company-decisions.js";
import { lineOf, OWNER_TYPES } from "../api/idea-activity.js";
import { streamRead } from "../api/stream-read.js";
import { installLanguage } from "../language.js";
import { readRelease } from "../release.js";
import { loadSettings } from "../runner/limits.js";
import { NOT_ACTIVITY } from "../state/activity.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { SCHEMA_VERSION, type LightSnapshot, type ProjectData, RAIL_COLUMNS } from "../lib/light-contract.js";
import type { Language } from "../../ui/src/lib/i18n.js";
import { buildCards, type PhotoSource } from "./cards.js";
import { cleanText, githubUrlOrNull } from "./clean.js";
import { LIGHT_IDEA_PREFIX } from "./ideas.js";

export const TITLE_MAX = 200;
export const LINE_MAX = 200;
export const ACTIVITY_MAX = 300;

/** Plania's keys as the contract takes them: PREFIX-<n>, PREFIX-I<n>, PREFIX-IDEA<n>, PREFIX-I<n>-<n>. */
export const PLANIA_KEY = /^[A-Z][A-Z0-9]{1,9}-(?:IDEA\d{1,6}|I\d{1,6}(?:-\d{1,6})?|\d{1,6})$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

// The stream's pure functions (ui/src/lib/corriente-stream.ts) are written for the screen's bundler (extensionless and
// "@/" imports), so the server loads them at run time, as the tests do, with the few shapes used here written out.
type Column = "idea" | "investigacion" | "diseno" | "plan" | "lista" | "construccion" | "revision";
type Lane = { slug: string; paused: boolean; next: string | null; cells: Record<Column, unknown[]>; agents: { col: Column }[]; you: { title: string; decision: Decision | null; lever: string | null; col: Column; key: string | null; since?: string | null }[] };
type OrgProject = { slug: string; light_reason: { text: string } | null };
type Stream = {
  laneOf: (p: OrgProject, summary: unknown, decisions: Decision[], companyPaused: boolean, language: Language) => Lane;
  headlineOf: (lanes: Lane[], decisions: Decision[], companyPaused: boolean, language: Language) => { now: string; you: string | null };
  totalsOf: (projects: OrgProject[], summaries: unknown[]) => { revision: number; open: number; done: number };
};
let stream: Promise<Stream> | null = null;
const loadStream = (): Promise<Stream> => (stream ??= import(new URL("../../ui/src/lib/corriente-stream.ts", import.meta.url).href) as Promise<Stream>);

type RailColumn = (typeof RAIL_COLUMNS)[number];
/** The stream's columns (ui/src/lib/corriente-stream.ts COLUMNS) in the contract's words. */
const RAIL_OF: Record<Column, RailColumn> = { idea: "idea", investigacion: "research", diseno: "design", plan: "plan", lista: "list", construccion: "build", revision: "review" };

type TeTocaKind = ProjectData["te_toca"]["items"][number]["kind"];
/** A pending decision's kind in Light's three words, plus step for what the owner does himself. */
const TE_TOCA_KIND: Record<Decision["kind"], TeTocaKind> = { question: "question", plan: "plan", proposal: "plan", leccion: "plan", deliverable: "delivery", pr: "delivery", release: "delivery", step: "step", action: "step" };

/** PLA-368: a Te toca thing with no decision behind it, by the lever that moves it. */
const LEVER_KIND: Record<string, TeTocaKind> = { responder: "question", construir: "plan", empezar: "plan", entregar: "delivery" };
const kindOf = (y: Lane["you"][number]): TeTocaKind => (y.decision ? TE_TOCA_KIND[y.decision.kind] : y.lever ? LEVER_KIND[y.lever] : undefined) ?? "step";

export type IdeaUpdate = LightSnapshot["idea_updates"][number];
export type AnswerUpdate = LightSnapshot["answer_updates"][number];

export type SnapshotDeps = {
  now?: Date;
  /** Secret values Plania holds (its env), cut wherever they appear. */
  known?: string[];
  heartbeat?: boolean;
  /** PLA-366: by when the next send goes out at the latest (default: now, for tests that build a snapshot alone). */
  nextBeatBy?: Date;
  /** Keys of Plania ideas that came from Light. */
  fromLight?: Set<string>;
  ideaUpdates?: IdeaUpdate[];
  /** PLA-I122: what became of the answers Light handed over. */
  answerUpdates?: AnswerUpdate[];
  /** PLA-I122: filled with where each photo the cards name is on this machine. */
  photos?: Map<string, PhotoSource>;
  /** markAlone asks git about deliveries that may accept themselves; tests pass a no-op. */
  markAlone?: (db: Db, decisions: Decision[], opts: { companyPaused: boolean }) => Promise<void>;
  version?: string;
};

const iso = (d: Date | string | null | undefined, fallback: Date): string => (d ? new Date(d) : fallback).toISOString();
/** A time as the contract takes it, or null for none or one that does not parse. */
const isoOrNull = (d: string | null | undefined): string | null => {
  const t = d ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
};
const PR_NUMBER = /\/pull\/(\d+)/;

export async function buildLightSnapshot(db: Db, deps: SnapshotDeps = {}): Promise<LightSnapshot> {
  const now = deps.now ?? new Date();
  const known = deps.known ?? [];
  const language = installLanguage();
  const title = (s: string | null | undefined) => cleanText(s ?? "", TITLE_MAX, known);
  const line = (s: string | null | undefined) => cleanText(s ?? "", LINE_MAX, known);
  const settings = await loadSettings(db);

  // ---- projects (all of them, paused ones included)
  const r = readerOf(db);
  const all = await r.find("projects", {}, { orderBy: [{ column: "slug" }] });
  // Every task once, the newest move first.
  const work = await r.find("tasks", {}, { orderBy: [{ column: "updatedAt", desc: true }] });
  const changedOf = new Map<string, Date>();
  for (const t of work) if (!changedOf.has(t.projectId)) changedOf.set(t.projectId, t.updatedAt);

  // ---- open initiatives and open ideas
  const initiatives = work.filter((t) => t.kind === "initiative" && t.status !== ST.done && t.status !== ST.wontDo).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const ideas = work.filter((t) => t.kind === "idea" && t.status === ST.open && t.promotedTo === null);
  const prUrls = initiatives.map((i) => githubUrlOrNull(i.prUrl)).filter((u): u is string => !!u);
  const prs = prUrls.length ? await r.find("pullRequests", { url: prUrls }) : [];

  // ---- running agents
  const live = await r.find("agentRuns", { status: ["starting", "running"] }, { orderBy: [{ column: "queuedAt" }] });
  const nameOf = new Map((live.length ? await r.find("agents", { id: [...new Set(live.map((x) => x.agentId))] }) : []).map((a) => [a.id, a.name]));
  const running = live.flatMap((x) => (nameOf.has(x.agentId) ? [{ ...x, name: nameOf.get(x.agentId)! }] : []));

  // ---- the stream: rail, Te toca, the home lines, totals
  const decisions = (await decisionsRead(db, now)).filter((d) => !d.id.startsWith(LIGHT_IDEA_PREFIX));
  await (deps.markAlone ?? ((d, ds, o) => markAlone(d, ds, o)))(db, decisions, { companyPaused: settings.companyPaused });
  // The screen reads these as JSON; the pure functions expect that shape.
  const company = JSON.parse(JSON.stringify(await companyRead(db, now))) as { projects: OrgProject[] };
  const summaries = JSON.parse(JSON.stringify(await streamRead(db))) as { slug: string }[];
  const { laneOf, headlineOf, totalsOf } = await loadStream();
  const cards = new Map(company.projects.map((p) => [p.slug, p]));
  const lanes = new Map<string, Lane>();
  for (const p of company.projects) {
    lanes.set(
      p.slug,
      laneOf(
        p,
        summaries.find((s) => s.slug === p.slug),
        decisions,
        settings.companyPaused,
        language,
      ),
    );
  }
  // PLA-I122: the card behind each thing on the lanes.
  const waitingCards = await buildCards(db, [...new Set([...lanes.values()].flatMap((l) => l.you.map((y) => y.decision)).filter((d): d is Decision => !!d))], known);
  for (const built of waitingCards.values()) for (const [id, at] of built.photos) deps.photos?.set(id, at);
  const home = headlineOf([...lanes.values()], decisions, settings.companyPaused, language);
  // v3: the title of the ticket or step each Te toca thing belongs to, by project and key.
  const youKeys = [...new Set([...lanes.values()].flatMap((l) => l.you.map((y) => y.key)).filter((k): k is string => !!k && PLANIA_KEY.test(k)))];
  const workTitles = youKeys.length
    ? new Map(
        work.filter((t) => youKeys.includes(t.key)).map((t) => [`${t.projectId}\u0000${t.key}`, t.title]),
      )
    : new Map<string, string>();
  const totals = totalsOf(company.projects, summaries);

  const out: LightSnapshot["projects"] = [];
  for (const p of all) {
    if (!SLUG.test(p.slug)) continue;
    const lane = lanes.get(p.slug);
    const card = cards.get(p.slug);
    const paused = settings.companyPaused || p.runsPaused || !!lane?.paused;
    const changed = [p.updatedAt?.toISOString(), changedOf.get(p.id)?.toISOString()].filter((x): x is string => !!x).sort().at(-1);
    const columns = Object.fromEntries(
      RAIL_COLUMNS.map((c) => {
        const col = (Object.keys(RAIL_OF) as Column[]).find((k) => RAIL_OF[k] === c)!;
        return [c, { count: lane?.cells[col].length ?? 0, in_progress: !!lane?.agents.some((a) => a.col === col) }];
      }),
    ) as ProjectData["rail"]["columns"];
    const you = lane?.you ?? [];
    const data: ProjectData = {
      initiatives: initiatives
        .filter((i) => i.projectId === p.id && PLANIA_KEY.test(i.key))
        .map((i) => {
          const url = githubUrlOrNull(i.prUrl);
          const n = url ? Number(PR_NUMBER.exec(url)?.[1] ?? 0) : 0;
          const row = prs.find((x) => x.url === url);
          const state = row?.state === "merged" || row?.state === "closed" ? row.state : "open";
          return {
            key: i.key,
            title: title(i.title) || i.key,
            status: cleanText(i.status, 40, known) || "…",
            next_action: i.nextAction.trim() ? line(i.nextAction) || null : null,
            pr: url && n > 0 ? { number: n, state, url } : null,
            updated_at: iso(i.updatedAt, now),
          };
        }),
      ideas: ideas
        .filter((i) => i.projectId === p.id && PLANIA_KEY.test(i.key))
        .map((i) => ({
          key: i.key,
          title: title(i.title) || i.key,
          stage: (["idea", "research", "design", "planning", "ready"] as const).find((s) => s === i.stage) ?? "idea",
          from_light: deps.fromLight?.has(i.key) ?? false,
          updated_at: iso(i.updatedAt, now),
        })),
      running: paused
        ? []
        : running
            .filter((r) => r.projectId === p.id && r.taskKey && PLANIA_KEY.test(r.taskKey))
            .map((r) => {
              // Cleaned before it is cut: a cut can leave half a token the scanner no longer knows.
              const role = cleanText(r.role, 40, known);
              return { agent: cleanText(r.name, 60, known) || role || "…", role, task_key: r.taskKey!, since: iso(r.startedAt ?? r.queuedAt, now) };
            }),
      te_toca: {
        count: you.length,
        items: you.map((y) => {
          const said = title(y.title) || "…";
          const key = y.key && PLANIA_KEY.test(y.key) ? y.key : null;
          const about = key ? title(workTitles.get(`${p.id}\u0000${key}`)) : "";
          return { kind: kindOf(y), title: said, column: RAIL_OF[y.col], key, since: isoOrNull(y.since), about: about && about !== said ? about : null, card: (y.decision && waitingCards.get(y.decision.id)?.card) || null };
        }),
      },
      rail: { columns, next_key: lane?.next && PLANIA_KEY.test(lane.next) ? lane.next : null, paused },
    };
    out.push({
      slug: p.slug,
      title: title(p.title) || p.slug,
      // The project's one sentence on the screen (Compañía's light): why it waits, empty when it is fine or paused.
      headline: line(card?.light_reason?.text),
      paused,
      changed_at: changed ?? now.toISOString(),
      data,
    });
  }

  return {
    schema_version: SCHEMA_VERSION,
    plania_version: (deps.version ?? readRelease().version).slice(0, 40),
    heartbeat: deps.heartbeat ?? false,
    sent_at: now.toISOString(),
    next_beat_by: (deps.nextBeatBy ?? now).toISOString(),
    totals: { in_review: totals.revision, open: totals.open, done: totals.done },
    headline: { primary: line(home.now), waiting: line(home.you) },
    projects: out,
    activity: await activityOf(db, all, line),
    idea_updates: deps.ideaUpdates ?? [],
    answer_updates: deps.answerUpdates ?? [],
  };
}

/**
 * The newest owner-facing events of every project's initiatives and their steps, one line each: «<title>: <what
 * happened>», in the words of the initiative's own feed (src/api/idea-activity.ts lineOf). Loose tickets and ideas
 * are left out: that feed has no words for them.
 */
async function activityOf(db: Db, all: { id: string; slug: string }[], line: (s: string) => string): Promise<LightSnapshot["activity"]> {
  const slugOf = new Map(all.filter((p) => SLUG.test(p.slug)).map((p) => [p.id, p.slug]));
  const r = readerOf(db);
  const quiet = new Set<string>(NOT_ACTIVITY);
  const newest = await r.find("events", { type: OWNER_TYPES.filter((t) => !quiet.has(t)), taskId: notNull() }, { orderBy: [{ column: "id", desc: true }], limit: ACTIVITY_MAX * 2 });
  const taskOf = new Map((newest.length ? await r.find("tasks", { id: [...new Set(newest.map((e) => e.taskId!))] }) : []).map((t) => [t.id, t]));
  const rows = newest.flatMap((e) => {
    const t = taskOf.get(e.taskId!);
    return t ? [{ projectId: e.projectId, type: e.type, actor: e.actor, payload: e.payload, createdAt: e.createdAt, title: t.title, kind: t.kind, phase: t.phase, parentId: t.parentId }] : [];
  });
  const out: LightSnapshot["activity"] = [];
  for (const r of rows) {
    const slug = r.projectId ? slugOf.get(r.projectId) : undefined;
    if (!slug) continue;
    const actor = (r.actor ?? {}) as { agent?: string; session_id?: string };
    const owner = actor.agent === "owner";
    const system = !actor.agent || actor.agent === "plania" || actor.session_id === "system";
    const isInit = r.kind === "initiative";
    if (!isInit && !(r.kind === "ticket" && r.parentId && r.phase !== null)) continue;
    const said = lineOf({ type: r.type, payload: (r.payload ?? {}) as Record<string, unknown>, owner, system, isInit, n: isInit ? null : r.phase, steps: 0, pr: null });
    if (!said || said.machine) continue;
    const text = line(`${cleanText(r.title, 120)} · ${said.text}`);
    if (!text) continue;
    out.push({ project_slug: slug, at: r.createdAt.toISOString(), kind: r.type.slice(0, 40), line: text });
    if (out.length >= ACTIVITY_MAX) break;
  }
  return out;
}
