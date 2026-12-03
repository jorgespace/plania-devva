// PLA-I82-13 (guided test 4): with settings.velocidad.revision = por_modulo, one initiative's six steps were accepted on
// their photos into the test copy and the initiative then left the Panel with no review for the owner; another, under
// the same setting, asked for every step (its steps touched payments, a risk). The promise of «por módulo» is one
// review per module, so it is kept on both paths:
//   When every step of an open initiative of a por_modulo project has landed (Merged, Released or Done, at least one),
//   Plania asks the owner once on the initiative: a human-only question «Revisa el módulo» with every step's photos
//   (the release reel's pictures, carried on Te toca's card), whether the steps went in on their photos or the owner
//   already accepted some of them. One per initiative (event modulo.revision). It is asked in the PO's name, so the
//   owner's answer («Quiero cambios», or his own words) wakes the PO on the initiative.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { writeVia } from "../runner/limits.js";
import { readerOf } from "../store/port.js";
import { ne } from "../store/types.js";
import { LANDED, OPEN_INITIATIVE, ST } from "../state/status.js";
import { velocidadOf } from "../runner/velocidad.js";
import { serviceAgent } from "../runner/events.js";
import { ask } from "../mcp/questions.js";
import { SYSTEM_ACTOR } from "../mcp/tx.js";
import { releaseReel, type ReelItem } from "../captures/probador.js";
import { defineWords, say } from "../words.js";

export const MODULE_REVIEW = "modulo.revision";

export const MODULE_REVIEW_WORDS = defineWords({
  es: {
    question: (title: string, n: number, onPhotos: number) =>
      `«${title}» está completo en la copia de prueba: ${n === 1 ? "su paso entró" : `sus ${n} pasos entraron`}${onPhotos ? ` (${onPhotos === n ? "todos" : onPhotos} con sus fotos, sin pedirte el visto bueno)` : ""}. Revisa el módulo entero antes de publicarlo.`,
    ok: "Se ve bien",
    changes: "Quiero cambios",
  },
  en: {
    question: (title: string, n: number, onPhotos: number) =>
      `«${title}» is complete in the test copy: ${n === 1 ? "its step went in" : `its ${n} steps went in`}${onPhotos ? ` (${onPhotos === n ? "all" : onPhotos} on their photos, without asking for your go-ahead)` : ""}. Review the whole module before publishing it.`,
    ok: "Looks good",
    changes: "I want changes",
  },
});

type Step = { key: string; title: string; status: string };

/** The open initiatives of a por_modulo project whose steps have all landed and that have no module review yet. */
async function due(db: Db, p: Project): Promise<{ id: string; key: string; title: string; steps: Step[] }[]> {
  const r = readerOf(db);
  const inits = await r.find("tasks", { projectId: p.id, kind: "initiative", status: [...OPEN_INITIATIVE].filter((s) => s !== ST.onHold) });
  const out: { id: string; key: string; title: string; steps: Step[] }[] = [];
  for (const i of inits) {
    // By phase (none last), then key, as Postgres ordered them.
    const steps = (await r.find("tasks", { parentId: i.id, kind: "ticket", status: ne(ST.wontDo) }))
      .sort((a, b) => (a.phase ?? Number.MAX_SAFE_INTEGER) - (b.phase ?? Number.MAX_SAFE_INTEGER) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((t) => ({ key: t.key, title: t.title, status: t.status }));
    if (!steps.length || !steps.every((s) => (LANDED as readonly string[]).includes(s.status))) continue;
    const seen = await r.count("events", { taskId: i.id, type: MODULE_REVIEW });
    if (!seen) out.push({ id: i.id, key: i.key, title: i.title, steps });
  }
  return out;
}

/** How many of these steps went into the test copy on their photos (accepted by the project's switch, not the owner). */
async function onPhotos(db: Db, projectId: string, keys: string[]): Promise<number> {
  if (!keys.length) return 0;
  const rows = await readerOf(db).find("events", { projectId, type: "pr.merged", taskKey: keys });
  return new Set(rows.filter((e) => (e.payload as { by?: unknown } | null)?.by === "auto").map((e) => e.taskKey)).size;
}

/** One pass: asks each due module's review. Returns the initiative keys asked. Never throws for one initiative. */
export async function sweepModuleReviews(db: Db): Promise<string[]> {
  const asked: string[] = [];
  const all = (await readerOf(db).find("projects")).filter((p) => velocidadOf(p.settings).revision === "por_modulo");
  for (const p of all) {
    for (const i of await due(db, p)) {
      try {
        const n = await onPhotos(db, p.id, i.steps.map((s) => s.key));
        const w = say(MODULE_REVIEW_WORDS);
        // Asked in the PO's name, so the owner's answer («Quiero cambios» and his words) wakes the PO on the initiative.
        const po = await serviceAgent(db, "product-owner", { id: p.id, slug: p.slug });
        const actor = po ? { agent: po.slug, session_id: "modulo-revision", machine: "plania" } : SYSTEM_ACTOR;
        const r = (await ask(
          db,
          { project: p.slug, key: i.key, question: w.question(i.title, i.steps.length, n), options: [w.ok, w.changes], human_only: true, urgency: "soon" },
          { actor, system: true, tool: "modulo.revision", requestId: `modulo:${i.id}` },
        )) as { question_id?: string };
        await writeVia(db, (uow) => uow.insert("events", { projectId: p.id, taskId: i.id, taskKey: i.key, type: MODULE_REVIEW, actor: SYSTEM_ACTOR, payload: { question_id: r.question_id ?? null, steps: i.steps.map((s) => s.key), on_photos: n } }), p.id);
        asked.push(i.key);
      } catch (e) {
        console.log(`[module-review] ${p.slug}/${i.key}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      }
    }
  }
  return asked;
}

/** The module review questions among these, with every step's photos: question id → reel. */
export async function moduleReels(db: Db, questionIds: string[]): Promise<Map<string, ReelItem[]>> {
  const out = new Map<string, ReelItem[]>();
  if (!questionIds.length) return out;
  const rd = readerOf(db);
  const wanted = new Set(questionIds);
  const rows = (await rd.find("events", { type: MODULE_REVIEW })).filter((e) => e.projectId && wanted.has(String((e.payload as { question_id?: unknown } | null)?.question_id ?? "")));
  const slugOf = new Map<string, string | null>();
  for (const r of rows) {
    if (!slugOf.has(r.projectId!)) slugOf.set(r.projectId!, (await rd.get("projects", { id: r.projectId! }))?.slug ?? null);
    const slug = slugOf.get(r.projectId!);
    if (!slug) continue;
    const payload = r.payload as { question_id: string; steps?: string[] };
    const keys = payload.steps ?? [];
    const titled = keys.length ? (await rd.find("tasks", { projectId: r.projectId!, key: keys })).map((t) => ({ key: t.key, title: t.title })) : [];
    const ordered = keys.map((k) => titled.find((t) => t.key === k)).filter((t): t is { key: string; title: string } => !!t);
    out.set(payload.question_id, await releaseReel(db, r.projectId!, slug, ordered));
  }
  return out;
}
