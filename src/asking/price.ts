// PLA-I86-10 (fork PLA-I3-15): the price of each check layer, as plan used per accepted change. Read from what the
// store already records about runs; nothing here estimates. For each accepted change (a change.accepted domain event,
// by anyone), every run on its ticket that started before the accept is put in one layer:
//   build      a run that is not the verifier's, before the ticket's first delivery
//   verify     every verifier run: QA's review
//   redo       a run that is not the verifier's, after the first delivery: the work a send-back asked for
// A run's plan used is its recorded tokens (input + output + cache, agent_runs.tokens_total) when its usage is known
// and it has ended. Otherwise it is unknown: counted as unknown, never as a number. Tokens an agent reported by hand
// (token_usage rows that are not a runner run's) count as known, in build or redo by their time.
import type { Db } from "../db/client.js";
import type { AgentRun, Project, TokenUsage } from "../db/schema.js";
import { readDomainEvents } from "../store/domain-events.js";
import { readerOf } from "../store/port.js";
import { classifyTask, touchedFilesOf } from "./facts.js";
import { WORK_KINDS, type WorkKind } from "./levels.js";
import { sendBacks } from "./offers.js";
import { totalOf } from "../lib/run-tokens.js";

export const LAYERS = ["build", "verify", "redo"] as const;
export type Layer = (typeof LAYERS)[number];
export type LayerUse = { tokens: number; runs: number; unknown: number };
export type ChangePrice = { key: string; kind: WorkKind; by: string; at: string; layers: Record<Layer, LayerUse> };
export type KindPrice = {
  kind: WorkKind;
  accepted: number;
  layers: Record<Layer, LayerUse>;
  // Known tokens per accepted change, per layer; null when no run of that layer had a known number.
  per_accepted: Record<Layer, number | null>;
  unknown_runs: number;
};
export type PriceRead = { changes: ChangePrice[]; kinds: KindPrice[]; unknown_runs: number };

const empty = (): Record<Layer, LayerUse> => ({ build: { tokens: 0, runs: 0, unknown: 0 }, verify: { tokens: 0, runs: 0, unknown: 0 }, redo: { tokens: 0, runs: 0, unknown: 0 } });

/** Pure: which layer a runner run belongs to, given the ticket's first delivery. A verifier function runs as qa. */
export function layerOf(run: Pick<AgentRun, "role" | "startedAt" | "queuedAt">, firstDelivery: Date | null): Layer {
  if (run.role === "qa") return "verify";
  const at = run.startedAt ?? run.queuedAt;
  return firstDelivery && at.getTime() > firstDelivery.getTime() ? "redo" : "build";
}

/** Pure: a run's known tokens, or null when its usage was not recorded (not known, or not ended). */
export const knownTokens = (run: Pick<AgentRun, "usageKnown" | "endedAt" | "tokensTotal">): number | null => (run.usageKnown && run.endedAt ? run.tokensTotal : null);

export async function priceOf(db: Db, p: Project): Promise<PriceRead> {
  const r = readerOf(db);
  const accepts = (await readDomainEvents(r, { projectId: p.id, types: ["change.accepted"] })).filter((e) => e.taskKey);
  const delivered = await readDomainEvents(r, { projectId: p.id, types: ["change.delivered"] });
  const sent = await sendBacks(db, p.id);
  // Tickets, their runs, their hand-reported tokens and the files they touched, in one read each.
  const keys = [...new Set(accepts.map((a) => a.taskKey!))];
  const tickets = new Map(keys.length ? (await r.find("tasks", { projectId: p.id, key: keys })).map((t) => [t.key, t]) : []);
  const runsOf = new Map<string, AgentRun[]>();
  const usageOf = new Map<string, TokenUsage[]>();
  if (tickets.size) {
    for (const x of await r.find("agentRuns", { projectId: p.id, taskKey: [...tickets.keys()] })) runsOf.set(x.taskKey!, [...(runsOf.get(x.taskKey!) ?? []), x]);
    for (const u of await r.find("tokenUsage", { projectId: p.id, taskKey: [...tickets.keys()] })) usageOf.set(u.taskKey!, [...(usageOf.get(u.taskKey!) ?? []), u]);
  }
  const touched = await touchedFilesOf(db, [...tickets.values()].map((t) => t.id));
  const changes: ChangePrice[] = [];
  const seen = new Set<string>();
  for (const a of accepts) {
    // One price per change: the first accept of a ticket (a second one would count its runs twice).
    if (seen.has(a.taskKey!)) continue;
    seen.add(a.taskKey!);
    const t = tickets.get(a.taskKey!);
    if (!t) continue;
    const firstTimes = [...delivered.filter((d) => d.taskKey === t.key).map((d) => d.at.getTime()), ...sent.filter((s) => s.key === t.key).map((s) => s.at.getTime())];
    const first = firstTimes.length ? new Date(Math.min(...firstTimes)) : null;
    const all = runsOf.get(t.key) ?? [];
    const runs = all.filter((x) => x.startedAt && x.startedAt.getTime() <= a.at.getTime());
    const layers = empty();
    for (const run of runs) {
      const l = layers[layerOf(run, first)];
      const n = knownTokens(run);
      l.runs++;
      if (n === null) l.unknown++;
      else l.tokens += n;
    }
    // Hand-reported tokens that no runner run wrote (the runner's run_id is "<run id>/<model>").
    const ids = new Set(all.map((x) => x.id));
    for (const u of usageOf.get(t.key) ?? []) {
      const runId = u.runId.split("/")[0]!;
      if (ids.has(runId) || u.at.getTime() > a.at.getTime()) continue;
      const l = layers[first && u.at.getTime() > first.getTime() ? "redo" : "build"];
      l.runs++;
      l.tokens += totalOf(u);
    }
    const c = await classifyTask(db, p, t, { touched });
    changes.push({ key: t.key, kind: c.kind, by: String(a.payload.by ?? "screen"), at: a.at.toISOString(), layers });
  }
  const kinds: KindPrice[] = WORK_KINDS.map((kind) => {
    const mine = changes.filter((c) => c.kind === kind);
    const layers = empty();
    for (const c of mine)
      for (const l of LAYERS) {
        layers[l].tokens += c.layers[l].tokens;
        layers[l].runs += c.layers[l].runs;
        layers[l].unknown += c.layers[l].unknown;
      }
    const per = {} as Record<Layer, number | null>;
    for (const l of LAYERS) per[l] = mine.length && layers[l].runs > layers[l].unknown ? Math.round(layers[l].tokens / mine.length) : null;
    return { kind, accepted: mine.length, layers, per_accepted: per, unknown_runs: LAYERS.reduce((s, l) => s + layers[l].unknown, 0) };
  });
  return { changes, kinds, unknown_runs: kinds.reduce((s, k) => s + k.unknown_runs, 0) };
}
