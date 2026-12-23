// PLA-I2-7: GET /api/limits, the page «Lo que el equipo nunca puede hacer» built from the real rules: the deny
// groups the runner passes to Claude (src/runner/deny.ts), the list of what leaves the machine (src/outbound.ts),
// where the agents' copies live and whether run isolation is on. Words in ui/src/lib/limites.ts.
import { Hono } from "hono";
import { limitsPage, type LimitsInput, type LimitsPage } from "../../ui/src/lib/limites.js";
import { installLanguage } from "../language.js";
import { OUTBOUND } from "../outbound.js";
import { withDb } from "../db/client.js";
import { lightConfig } from "../light/sign.js";
import { lightStatus } from "../light/status.js";
import type { LightStatusView } from "../../ui/src/lib/plania-light.js";
import { DENY_GROUPS, RUN_GROUP_IDS } from "../runner/deny.js";
import { isolationOf } from "../runner/runner.js";
import { worktreeRoot } from "../runner/worktree.js";

export const limitsInput = (env: NodeJS.ProcessEnv = process.env): LimitsInput => ({
  groups: DENY_GROUPS.map((g) => ({ id: g.id, does: g.rules.map((r) => r.does), rules: g.rules.length })),
  everyRun: [...RUN_GROUP_IDS],
  outbound: OUTBOUND.map((o) => ({ id: o.id, optional: o.optional })),
  worktrees: worktreeRoot(env),
  isolation: isolationOf(env),
});

// Plania Light: its line on the page (projects out, the last send) is read from the database only when it was set
// up, so the page never waits on the database otherwise.
async function lightNow(env: NodeJS.ProcessEnv = process.env): Promise<LightStatusView | null> {
  if (lightConfig(env) === null) return null;
  try {
    return await withDb((db) => lightStatus(db, env));
  } catch {
    return null;
  }
}

// PLA-I2-10: the page in the install's language.
export function limitsRoutes(read: () => LimitsPage | Promise<LimitsPage> = async () => limitsPage({ ...limitsInput(), light: await lightNow() }, installLanguage())) {
  const routes = new Hono();
  routes.get("/", async (c) => c.json(await read()));
  return routes;
}
