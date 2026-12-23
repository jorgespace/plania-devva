// Plania Light, phase 4 on Plania's side: ideas the owner left on Light come back in the sync response, wait in Te toca
// as «Llegó de Plania Light» (decision id x-<Light's id>), and become something only when he taps: «Darle forma» makes
// the idea with createPoIdea (origin «Plania Light») and Light hears `accepted` with its key; «Descartar» and Light
// hears `discarded`. Nothing is made, woken or answered without that tap.
import type { Db } from "../db/client.js";
import type { Decision } from "../api/company-decisions.js";
import { defineWords, say } from "../words.js";
import type { SyncResponse } from "../lib/light-contract.js";
import type { IdeaUpdate } from "./snapshot.js";
import { FORGET_DISCARDED_MS, readIdeas, updateIdeas, type LightIdea, type LightIdeas } from "./state.js";

export const LIGHT_IDEA_PREFIX = "x-";
/** Where an idea from Light says it came from (createPoIdea's `from`, src/api/places.ts). */
export const LIGHT_PLACE = "Plania Light";

export const LIGHT_IDEA_WORDS = defineWords({
  es: {
    detail: (source: "screen" | "mcp"): string => (source === "mcp" ? "Llegó de Plania Light, desde Claude." : "Llegó de Plania Light."),
    gone: "Esa idea ya no está.",
    already: "Esa idea ya tiene tu respuesta.",
    notHere: "Aquí la idea se manda a darle forma o se descarta.",
    noProject: "Ese proyecto ya no está en Plania. Descarta la idea o déjala en otro proyecto.",
  },
  en: {
    detail: (source: "screen" | "mcp"): string => (source === "mcp" ? "It came from Plania Light, through Claude." : "It came from Plania Light."),
    gone: "That idea is gone.",
    already: "That idea already has your answer.",
    notHere: "Here the idea is sent to be shaped, or dropped.",
    noProject: "That project is no longer in Plania. Drop the idea, or leave it in another project.",
  },
});

const firstLine = (text: string) => {
  const line = text.trim().split("\n")[0]!.trim();
  return line.length > 120 ? `${line.slice(0, 117)}…` : line;
};

/** Stores the ideas Light handed back that Plania did not have yet. Returns how many were new. */
export async function receiveIdeas(db: Db, pending: SyncResponse["pending_ideas"], now: Date): Promise<number> {
  let fresh = 0;
  if (!pending.length) return 0;
  await updateIdeas(db, (ideas) => {
    const next = { ...ideas };
    fresh = 0;
    for (const i of pending) {
      if (next[i.id]) continue;
      next[i.id] = { id: i.id, project_slug: i.project_slug, text: i.text, source: i.source, created_at: i.created_at, received_at: now.toISOString(), status: "pending", plania_key: null, decided_at: null, reported: null };
      fresh += 1;
    }
    return next;
  });
  return fresh;
}

/** What Light has not been told yet: received for a new one, then accepted (with its key) or discarded. */
export function ideaUpdatesOf(ideas: LightIdeas): IdeaUpdate[] {
  const out: IdeaUpdate[] = [];
  for (const i of Object.values(ideas)) {
    if (i.status === "accepted" && i.plania_key && i.reported !== "accepted") out.push({ id: i.id, status: "accepted", plania_key: i.plania_key });
    else if (i.status === "discarded" && i.reported !== "discarded") out.push({ id: i.id, status: "discarded" });
    else if (i.status === "pending" && i.reported === null) out.push({ id: i.id, status: "received" });
  }
  return out;
}

/** After Light accepted a sync: what it was told is now `reported`; long-discarded ideas are forgotten. */
export async function markReported(db: Db, sent: IdeaUpdate[], now: Date): Promise<void> {
  await updateIdeas(db, (ideas) => {
    const next: LightIdeas = {};
    for (const [id, i] of Object.entries(ideas)) {
      const told = sent.find((u) => u.id === id);
      const idea: LightIdea = told ? { ...i, reported: told.status } : i;
      if (idea.status === "discarded" && idea.reported === "discarded" && idea.decided_at && now.getTime() - Date.parse(idea.decided_at) > FORGET_DISCARDED_MS) continue;
      next[id] = idea;
    }
    return next;
  });
}

/** The cards: one per idea waiting for the owner's tap; decided ones stay a day, as other decisions do. */
export async function lightIdeaRows(db: Db, since: Date): Promise<Decision[]> {
  const w = say(LIGHT_IDEA_WORDS);
  const out: Decision[] = [];
  for (const i of Object.values(await readIdeas(db))) {
    const decided = i.status !== "pending";
    if (decided && !(i.decided_at && Date.parse(i.decided_at) > since.getTime())) continue;
    out.push({
      id: `${LIGHT_IDEA_PREFIX}${i.id}`,
      project: i.project_slug,
      title: firstLine(i.text),
      kind: "step",
      options: null,
      actions: decided ? [] : ["forma", "descartar"],
      state: decided ? { action: i.status === "accepted" ? "forma" : "descartar", at: i.decided_at!, result: i.plania_key ? { key: i.plania_key } : {} } : null,
      at: i.received_at,
      ref: i.plania_key,
      detail: w.detail(i.source),
      links: [],
      body: i.text,
      checks: null,
      release: null,
      combinable: [],
      recommended_reason: null,
      plan: null,
      evidence: null,
      files: null,
      preview_url: null,
      hold: null,
      asker: null,
      file_step: null,
      verify: null,
    });
  }
  return out;
}

export type LightIdeaAct = (db: Db, slug: string, text: string) => Promise<{ key: string } | { error: string; status: 404 | 409; hint: string }>;
export type LightIdeaOutcome = { ok: true; state: { action: string; at: string; result: Record<string, unknown> }; created: { kind: "idea"; key: string } | null } | { error: string; status: 400 | 404 | 409; hint: string };

/**
 * The owner's tap on a card. «forma» calls `shape` (createPoIdea through the screen's own guard, so a paused company,
 * a paused project or a project with no PO refuse as they do for «Darle forma» anywhere else); «descartar» only marks
 * it. One tap at a time per idea (one server process), so a double tap makes one idea.
 */
const shaping = new Set<string>();
export async function actOnLightIdea(db: Db, id: string, action: string, shape: LightIdeaAct, now = new Date()): Promise<LightIdeaOutcome> {
  const w = say(LIGHT_IDEA_WORDS);
  if (action !== "forma" && action !== "descartar") return { error: "INVALID_ACTION", status: 400, hint: w.notHere };
  const idea = (await readIdeas(db))[id];
  if (!idea) return { error: "DECISION_NOT_FOUND", status: 404, hint: w.gone };
  if (idea.status !== "pending") return { error: "ALREADY_ACTED", status: 409, hint: w.already };
  const at = now.toISOString();
  if (action === "descartar") {
    let won = false;
    await updateIdeas(db, (ideas) => {
      const cur = ideas[id];
      if (!cur || cur.status !== "pending") return ideas;
      won = true;
      return { ...ideas, [id]: { ...cur, status: "discarded", decided_at: at } };
    });
    if (!won) return { error: "ALREADY_ACTED", status: 409, hint: w.already };
    return { ok: true, state: { action: "descartar", at, result: {} }, created: null };
  }
  if (shaping.has(id)) return { error: "ALREADY_ACTED", status: 409, hint: w.already };
  shaping.add(id);
  let made: Awaited<ReturnType<LightIdeaAct>>;
  try {
    if ((await readIdeas(db))[id]?.status !== "pending") return { error: "ALREADY_ACTED", status: 409, hint: w.already };
    made = await shape(db, idea.project_slug, idea.text);
    if ("error" in made) return made.error === "PROJECT_NOT_FOUND" ? { ...made, hint: w.noProject } : made;
    const key = made.key;
    await updateIdeas(db, (ideas) => {
      const cur = ideas[id];
      return cur ? { ...ideas, [id]: { ...cur, status: "accepted", plania_key: key, decided_at: at } } : ideas;
    });
  } finally {
    shaping.delete(id);
  }
  return { ok: true, state: { action: "forma", at, result: { key: made.key } }, created: { kind: "idea", key: made.key } };
}
