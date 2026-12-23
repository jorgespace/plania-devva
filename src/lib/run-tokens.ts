// PLA-I96-1: the one place that says what a run's tokens are. The runner, replay, the scoreboard and every screen
// read import from here; nothing else sums a run's tokens.
//
// A run's tokens are its own usage, every kind of it: input, output, cache read and cache write. Cache writes and
// reads are three quarters of what a run costs, so a figure without them is not the run's figure.
//
// Own usage: the CLI's result line carries modelUsage, the SESSION's running total, and (CLI 2.1.3xx on)
// model_usage_since_last_result, the usage since the previous result, i.e. this run's own. A resumed session's
// modelUsage carries every earlier run forward, so summing it counts those runs again. ownModelUsage prefers the
// per-run field; without it the caller subtracts what the session's earlier runs already recorded (minusEarlier).

export type TokenCounts = { input: number; output: number; cacheRead: number; cacheCreate: number };
// costUsd: the CLI's list-price figure for that model's usage (null when the line does not carry one).
export type ModelTokens = TokenCounts & { model: string; costUsd: number | null };

export const NO_COUNTS: Readonly<TokenCounts> = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheCreate: 0 });

/** Every kind of token of one run (or of a sum of runs). */
export const totalOf = (t: TokenCounts): number => t.input + t.output + t.cacheRead + t.cacheCreate;

export function sumTokens(list: readonly TokenCounts[]): TokenCounts {
  const out = { ...NO_COUNTS };
  for (const t of list) {
    out.input += t.input;
    out.output += t.output;
    out.cacheRead += t.cacheRead;
    out.cacheCreate += t.cacheCreate;
  }
  return out;
}

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);
const money = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** One usage object of the result line ({model: {inputTokens, outputTokens, cacheReadInputTokens, …, costUSD}}). */
export function parseModelUsage(raw: unknown): ModelTokens[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, Record<string, unknown>>)
    .filter(([model, usage]) => model.trim() && usage && typeof usage === "object")
    .map(([model, usage]) => ({
      model: model.slice(0, 80),
      input: count(usage.inputTokens),
      output: count(usage.outputTokens),
      cacheRead: count(usage.cacheReadInputTokens),
      cacheCreate: count(usage.cacheCreationInputTokens),
      costUsd: money(usage.costUSD),
    }));
}

export type OwnUsage = {
  models: ModelTokens[];
  // true: the line said this run's own usage (model_usage_since_last_result). false: models is the session's running
  // total, which a resumed session must reduce by its earlier runs (minusEarlier).
  own: boolean;
  // The line carried any usage at all (a result with turns but none spent tokens nobody can count).
  hasUsage: boolean;
};

/** What one result line says the run itself used. */
export function ownModelUsage(event: Record<string, unknown>): OwnUsage {
  const since = event.model_usage_since_last_result;
  if (since && typeof since === "object" && !Array.isArray(since)) {
    const models = parseModelUsage(since);
    const session = event.modelUsage;
    const sessionHas = !!session && typeof session === "object" && Object.keys(session as object).length > 0;
    return { models, own: true, hasUsage: models.length > 0 || sessionHas };
  }
  const total = event.modelUsage;
  const models = parseModelUsage(total);
  return { models, own: false, hasUsage: !!total && typeof total === "object" && Object.keys(total as object).length > 0 };
}

/** A session's running total less what its earlier runs already recorded: each kind is cut by the earlier sum (never
 *  below 0) and the cut is spread over the models in proportion, so the per-model rows still add up to the run's. The
 *  cost is cut by the share of tokens that is left. */
export function minusEarlier(models: readonly ModelTokens[], earlier: TokenCounts): ModelTokens[] {
  if (totalOf(earlier) === 0) return models.map((m) => ({ ...m }));
  const all = sumTokens(models);
  const keep = (k: keyof TokenCounts): number => (all[k] > 0 ? Math.max(0, all[k] - earlier[k]) / all[k] : 0);
  const share = { input: keep("input"), output: keep("output"), cacheRead: keep("cacheRead"), cacheCreate: keep("cacheCreate") };
  const totalAll = totalOf(all);
  return models.map((m) => {
    const out = {
      model: m.model,
      input: Math.round(m.input * share.input),
      output: Math.round(m.output * share.output),
      cacheRead: Math.round(m.cacheRead * share.cacheRead),
      cacheCreate: Math.round(m.cacheCreate * share.cacheCreate),
      costUsd: m.costUsd,
    };
    if (m.costUsd != null) out.costUsd = totalOf(m) > 0 && totalAll > 0 ? m.costUsd * (totalOf(out) / totalOf(m)) : 0;
    return out;
  });
}

/** The tokens of a run row (agent_runs), every kind. */
export const runTokensOf = (r: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreateTokens: number }): number =>
  r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheCreateTokens;

/** The same for a token_usage row. */
export const usageTokensOf = (u: TokenCounts): number => totalOf(u);

/** PLA-I96-2: a run's cost at list price, the sum of its models' own figures. Null when any model's is missing: a
 *  partial sum would look like a cost and be less than one. Notional on a subscription; whoever shows it says so. */
export function costOf(models: readonly ModelTokens[]): number | null {
  if (!models.length) return null;
  let sum = 0;
  for (const m of models) {
    if (m.costUsd == null) return null;
    sum += m.costUsd;
  }
  return Math.round(sum * 1e6) / 1e6;
}
