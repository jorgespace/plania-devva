// PLA-I122: the card behind each Te toca thing, as Plania Light shows it (src/lib/light-contract.ts cardSchema), and
// what an answer given there means here.
//   - The words are the decision's own (src/api/company-decisions.ts), each through the secret cleaner. A card the
//     fail-closed check still finds something in is dropped alone: the thing stays listed, with no card, and the rest
//     of the plan keeps going out.
//   - `id` and `rev` are UUIDs made from the decision's id and from what the card says, so Light never holds a row id.
//     An answer carries both: src/light/answers.ts applies it only while `rev` is still what the card says.
//   - Four answers exist on Light: approve, changes, choose, reply. What is done by hand, publishing, a lesson, and a
//     plan that asks its own questions have none: they are the Mac's. Approving a delivery merges, at most, into the
//     project's start branch (mergePr in src/api/thread-actions.ts), which is never a protected one.
//   - Photos go apart (src/light/photos.ts); the card names them by a UUID made from the still's id.
import { createHash } from "node:crypto";
import type { Db } from "../db/client.js";
import type { Decision, DecisionInput } from "../api/company-decisions.js";
import { MODULE_REVIEW_WORDS, reviewRounds } from "../api/module-review.js";
import { stepFotos, type FotoCambio } from "../captures/fotos-cambio.js";
import { CARD_BODY_MAX, CARD_PHOTOS_MAX, CARD_TEXT_MAX, cardSchema, type Card, type CardAction, type PendingAnswer } from "../lib/light-contract.js";
import { isOneBranch } from "../runner/one-branch.js";
import { readerOf } from "../store/port.js";
import { cleanBlock, cleanText, finalCheck } from "./clean.js";

/** A UUID (version 8) made from a text: the same text always gives the same one, and it says nothing about it. */
export function uuidOf(kind: string, text: string): string {
  const h = createHash("sha256").update(`plania-light:${kind}:${text}`).digest("hex");
  const variant = ((parseInt(h[16]!, 16) & 3) | 8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Where a card's photo is on this machine: the still behind the UUID Light knows it by. */
export type PhotoSource = { slug: string; still: string };
export type BuiltCard = { card: Card; photos: Map<string, PhotoSource> };

const OK = [MODULE_REVIEW_WORDS.es.ok, MODULE_REVIEW_WORDS.en.ok];
const CHANGES = [MODULE_REVIEW_WORDS.es.changes, MODULE_REVIEW_WORDS.en.changes];

/** The module review: a question whose two options are «Se ve bien» and «Quiero cambios». */
const isReview = (d: Decision): boolean => d.kind === "question" && d.options?.length === 2 && OK.includes(d.options[0]!.label) && CHANGES.includes(d.options[1]!.label);

/** What Light may offer on this decision, whatever holds it now. */
export function cardActions(d: Decision): CardAction[] {
  if (d.state) return [];
  if (isReview(d)) return ["approve", "changes"];
  const has = (a: Decision["actions"][number]) => d.actions.includes(a);
  if (d.kind === "question" || d.kind === "proposal") return [...(has("elegir") && d.options?.length ? (["choose"] as const) : []), ...(has("responder") ? (["reply"] as const) : [])];
  if (d.kind === "pr" || d.kind === "deliverable") return [...(has("aceptar") || has("fusionar") ? (["approve"] as const) : []), ...(has("cambios") ? (["changes"] as const) : [])];
  // An order's plan loses the words of «Cambiar algo» (it goes back to the box on the screen), and a plan with
  // questions of its own is answered where they are shown.
  if (d.kind === "plan" && has("empezar") && !d.plan?.questions?.length) return d.plan?.leg ? ["approve", "changes"] : ["approve"];
  return [];
}

/** An answer from Light as the screen's own input for this decision. */
export function inputOf(d: Decision, a: Exclude<PendingAnswer, { action: "comment" }>): DecisionInput {
  if (a.action === "choose") return { action: "elegir", option: a.option };
  if (a.action === "reply") return { action: "responder", text: a.text };
  if (a.action === "approve") {
    if (d.kind === "question") return { action: "elegir", option: 1 };
    if (d.kind === "plan") return { action: "empezar" };
    return { action: d.actions.includes("fusionar") ? "fusionar" : "aceptar" };
  }
  if (d.kind === "question") return { action: "responder", text: `${d.options![1]!.label}: ${a.text}` };
  if (d.kind === "plan") return { action: "cambiar", text: a.text };
  return { action: "cambios", text: a.text };
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

function photoOf(f: FotoCambio, title: string, known: string[]): Card["photos"][number] | null {
  if (!f.width || !f.height) return null;
  const p = f.part;
  return {
    id: uuidOf("photo", f.id),
    label: cleanText(f.label, 80, known) || cleanText(title, 80, known) || "…",
    viewport: f.viewport === "phone" || (f.viewport !== "desktop" && f.width < 700) ? "phone" : "desktop",
    w: f.width,
    h: f.height,
    part: p ? { x: clamp(p.x / f.width), y: clamp(p.y / f.height), w: clamp(p.w / f.width), h: clamp(p.h / f.height) } : null,
    old: !!f.old,
  };
}

/** One decision's card. Null when even cleaned it would not pass the contract or the secret check. */
async function cardOf(db: Db, d: Decision, project: { id: string; slug: string; photos: boolean }, known: string[]): Promise<BuiltCard | null> {
  const text = (s: string | null | undefined) => cleanText(s ?? "", CARD_TEXT_MAX, known);
  const task = d.ref ? await readerOf(db).get("tasks", { projectId: project.id, key: d.ref }) : undefined;
  const review = isReview(d);
  const allowed = cardActions(d);

  // ---- what changed, and its photos: every step of the initiative on its review; the ticket itself on a delivery
  let steps: { title: string; line: string | null; fotos: FotoCambio[] }[] = [];
  if (d.fotos) steps = d.fotos.pasos.map((p) => ({ title: p.title, line: p.frase, fotos: p.fotos }));
  else if ((d.kind === "pr" || d.kind === "deliverable") && task?.kind === "ticket") steps = [{ title: task.title, line: task.muestra?.frase ?? null, fotos: await stepFotos(db, project.slug, task) }];
  const photos = new Map<string, PhotoSource>();
  const shown: Card["photos"] = [];
  if (project.photos) {
    // The newest of this round first; what he already saw goes after it.
    const all = steps.flatMap((s) => s.fotos.map((f) => ({ f, title: s.title })));
    for (const { f, title } of [...all.filter((x) => !x.f.old), ...all.filter((x) => x.f.old)]) {
      const p = photoOf(f, title, known);
      if (!p || photos.has(p.id) || shown.length >= CARD_PHOTOS_MAX) continue;
      photos.set(p.id, { slug: project.slug, still: f.id });
      shown.push(p);
    }
  }

  const plan = d.plan ? [d.plan.understood, ...d.plan.steps.map((s, i) => `${i + 1}. ${s.title}${s.done_when ? ` (${s.done_when})` : ""}`), d.plan.cost].filter(Boolean).join("\n") : null;
  const rounds = review ? await reviewRounds(db, d.id.slice(2)) : null;
  const says = {
    body: cleanBlock(plan ?? d.body ?? d.detail ?? "", CARD_BODY_MAX, known),
    options: review ? [] : (d.options ?? []).slice(0, 12).map((o) => ({ n: o.n, label: cleanText(o.label, 200, known) || "…", recommended: o.recommended, effect: text(o.effect) || null, cost: text(o.cost) || null })),
    effect: !allowed.includes("approve") ? null : d.kind === "plan" ? ("start" as const) : d.actions.includes("fusionar") || (review && task && (await isOneBranch(db, task.id))) ? ("test_copy" as const) : ("accept" as const),
    changed: steps.slice(0, 30).map((s) => ({ title: cleanText(s.title, 200, known) || "…", line: text(s.line) || null })),
    assumed: (d.final?.assumed ?? []).map((a) => text(`${a.question} ${a.answer}`)).filter(Boolean).slice(0, 20),
    findings: (d.cierre?.findings ?? []).map((f) => text(f.step_title ? `${f.step_title}: ${f.what}` : f.what)).filter(Boolean).slice(0, 20),
    photos: shown,
  };
  const card: Card = {
    id: uuidOf("card", d.id),
    // What he read. Not the hold or the offered answers: the tests turning green change nothing he saw.
    rev: uuidOf("rev", JSON.stringify([d.id, cleanText(d.title, 200, known), says])),
    ...says,
    actions: d.hold ? allowed.filter((a) => a !== "approve") : allowed,
    hold: d.hold && allowed.includes("approve") ? text(d.hold) || null : null,
    rounds: (rounds?.said ?? []).slice(0, 5).map((r) => ({ n: r.n, at: r.at.toISOString(), said: text(r.answer) || "…" })),
    round: rounds?.round ?? null,
  };
  if (!cardSchema.safeParse(card).success || finalCheck(card, known).length) return null;
  return { card, photos };
}

/** The cards of these decisions, by decision id. A card that fails is left out; it never stops the others. */
export async function buildCards(db: Db, decisions: Decision[], known: string[] = []): Promise<Map<string, BuiltCard>> {
  const out = new Map<string, BuiltCard>();
  const open = decisions.filter((d) => !d.state && d.project);
  if (!open.length) return out;
  const rows = await readerOf(db).find("projects", { slug: [...new Set(open.map((d) => d.project!))] });
  const by = new Map(rows.map((p) => [p.slug, { id: p.id, slug: p.slug, photos: p.settings?.light_photos !== false }]));
  for (const d of open) {
    const p = by.get(d.project!);
    if (!p) continue;
    const built = await cardOf(db, d, p, known).catch((e) => {
      console.log(`[light] card left out: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      return null;
    });
    if (built) out.set(d.id, built);
  }
  return out;
}
