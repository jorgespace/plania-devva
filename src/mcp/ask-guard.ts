// PLA-I82-10 and PLA-I82-11 (guided test 4): two guards on ask, the tool that puts a question to the owner.
//   Technical words. Cards asked a non-programmer to grant `gh pr create`, decide on `npm run format:check`, export
//   TEST_DATABASE_URL, «waive del check 4» or «cambiar la rama de origen». An agent's question that names a command, an
//   env variable, a branch or a check number is refused with a hint, and the blocker goes to whoever runs Plania: a
//   ticket in Plania's own project (the operator card), one per stuck ticket, never an owner decision.
//   Repeats. A re-run asked the same question again minutes after the owner answered it. A question close to one the
//   owner already answered on the same ticket is refused with that answer.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { SYSTEM_ACTOR, type Q } from "./tx.js";

// Each entry: what it catches, as the refusal names it. Conservative: plain Spanish and English about the app pass.
const TECHNICAL: { why: string; re: RegExp }[] = [
  { why: "code in backticks", re: /`[^`]+`/ },
  { why: "a command", re: /\b(?:gh|git|npm|pnpm|npx|yarn|node|psql|pg_dump|drizzle-kit|curl|bash|sudo|docker|vercel)\s+[a-z][\w:-]*/i },
  { why: "a script name", re: /\b[a-z]+:(?:check|fix|test|build|dev|lint|generate|migrate|push|seed)\b/i },
  { why: "an env variable", re: /\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/ },
  { why: "a branch", re: /\b(?:ramas?|branch(?:es)?|base_branch|origin\/[\w./-]+|rebase|merge conflict)\b/i },
  { why: "a check number", re: /\bchecks?\s*#?\d+\b|\bwaive[rd]?\b|\bwaiver\b/i },
  // PLA-337: a run may never replace what is already pushed, so the owner's yes changes nothing.
  { why: "replacing pushed work", re: /\breemplaz\w+\s+(?:lo\s+que|es[eo]s?\s+cambios?|el\s+cambio|los\s+cambios)\s+(?:que\s+)?ya\s+(?:est[aá]n?\s+)?subid[oa]s?\b|\bforce[- ]?push\w*|\breescrib\w+\s+(?:el\s+)?historial\b|\brewrit\w+\s+(?:the\s+)?(?:pushed\s+commits?|history)\b/i },
  { why: "a permission rule", re: /\b(?:clasificador de permisos|permission classifier|permiso de bash|bash permission|allowlist|deny rule)\b/i },
];

/** What makes a question technical, one entry per kind; empty when it reads as a question for the owner. */
export function technicalTerms(text: string): string[] {
  const out: string[] = [];
  for (const t of TECHNICAL) {
    const m = t.re.exec(text);
    if (m) out.push(`${t.why}: ${m[0].slice(0, 60)}`);
  }
  return out;
}

export const TECHNICAL_HINT =
  "The owner is not a programmer and cannot act on commands, env variables, branches, check numbers or permissions. Ask about what the app should do, in plain words, or not at all. A technical blocker is Plania's: it is filed for whoever runs Plania (operator_card); record what you tried with add_result and finish or hand the step back.";

// Words that carry meaning: lowercased, accents off, 4+ letters, no stop words.
const STOP = new Set(["para", "como", "esta", "este", "esto", "pero", "porque", "sobre", "cuando", "donde", "quieres", "prefieres", "should", "would", "which", "with", "that", "this", "from", "have", "what", "your", "they"]);
const wordsOf = (s: string): Set<string> =>
  new Set(
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );

/** How alike two questions are: the share of meaningful words they have in common (0..1). */
export function overlap(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  // Against the longer of the two, so a short question is not taken for a repeat of a longer, different one.
  return both / Math.max(x.size, y.size);
}
export const REPEAT_AT = 0.7;

/** The owner's answered question on this ticket that this one repeats, if any (the closest). */
export async function answeredRepeat(tx: Q, t: Pick<Task, "id">, question: string) {
  const rows = await readerOf(tx).find("questions", { taskId: t.id, answeredAt: notNull() });
  let best: (typeof rows)[number] | null = null;
  let score = 0;
  for (const r of rows) {
    const s = overlap(question, r.question);
    if (s >= REPEAT_AT && s > score) [best, score] = [r, s];
  }
  return best;
}

const operatorCardTitle = (p: Pick<Project, "title">, t: Pick<Task, "title">) => `Bloqueo técnico en ${p.title}: «${t.title.slice(0, 80)}»`;

/** PLA-337: whether a step has an open operator card, so the stuck-step card can say what holds it. */
export async function hasOpenOperatorCard(db: Db, p: Pick<Project, "id" | "title">, t: Pick<Task, "title">, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const title = operatorCardTitle(p, t);
  const r = readerOf(db);
  const own = await r.get("projects", { slug: env.PLANIA_PROMPTS_PROJECT || "plania" });
  return (await r.find("tasks", { projectId: own?.id ?? p.id, title })).some((x) => x.status !== ST.done && x.status !== ST.wontDo);
}

/**
 * The operator card: one open ticket in Plania's own project per stuck ticket, holding the technical question. Plania's
 * project is PLANIA_PROMPTS_PROJECT (default plania), where its own work lives; an install without it gets no card and
 * the refusal says so. Returns the card's key, or null.
 */
export async function operatorCard(db: Db, p: Pick<Project, "slug" | "title">, t: Pick<Task, "key" | "title">, question: string, terms: string[], env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  // PLA-I82-10 (owner's call, 2026-12-01): an install without Plania's own project used to get no card at all, so the
  // stuck step reached nobody. The card then goes to the project that asked, on its board.
  const own = env.PLANIA_PROMPTS_PROJECT || "plania";
  const r = readerOf(db);
  const found = await r.get("projects", { slug: own });
  const home = found ?? (p.slug == null ? undefined : await r.get("projects", { slug: p.slug }));
  if (!home) return null;
  const slug = home.slug;
  const title = operatorCardTitle(p, t);
  const text = `${p.slug}/${t.key} preguntó al dueño algo técnico (${terms.join("; ")}): «${question.slice(0, 1500)}»`;
  // Loaded here: writes.ts imports questions.ts, which imports this module.
  const { createTask, setTask } = await import("./writes.js");
  const ctx = { actor: SYSTEM_ACTOR, system: true };
  const open = (await r.find("tasks", { projectId: home.id, title })).find((x) => x.status !== ST.done && x.status !== ST.wontDo);
  if (open) {
    // PLA-321: one note per distinct question. The same refused question asked again (a job's tick) wrote one card
    // about 4,400 identical notes in three days.
    const [last] = await r.find("events", { taskId: open.id, type: "note" }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
    if ((last?.payload as { text?: unknown } | undefined)?.text !== text) await setTask(db, { project: slug, key: open.key, note: text }, ctx);
    return open.key;
  }
  const made = (await createTask(
    db,
    {
      project: slug,
      title,
      work_type: "ops",
      status: ST.backlog,
      origin: "discovered",
      scope: `${text}\n\nUn agente se quedó sin poder seguir por algo que el dueño no puede resolver desde la pantalla. Arreglarlo en Plania (permisos, variables de la corrida, ramas, revisiones) para que ningún proyecto vuelva a preguntarlo.`,
      checks: ["El paso que se quedó sin seguir avanza sin preguntarle al dueño"],
    },
    ctx,
  )) as { key: string };
  return made.key;
}
