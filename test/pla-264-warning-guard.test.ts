// PLA-264: a run's stream said allowed_warning for the seven-day window at 26 % with both windows «allowed», and the
// plan guard stopped every run as if the plan were at its limit, showing the five-hour reset. Now an allowed_warning
// stops runs only when the window it warns about is at or over the owner's guard percentage, or when a unified window
// is not «allowed»; a hold shows that window's reset; a reading that does not say which window warned stops as before.
// The owner's guard setting is untouched. Pure functions, plus one round trip through a throwaway test database.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { lastReading, planGuardSummary, planView, recordReading } = await import("../src/runner/limits.js");
const { capacityHold } = await import("../src/runner/hold.js");
const { parseRateLimit } = await import("../src/runner/stream.js");
const ui = (await import(new URL("../ui/src/lib/compania.ts", import.meta.url).href)) as Record<string, any>;

const now = new Date("2026-12-04T18:05:00Z");
const FIVE_RESET = 1796424600; // 2026-12-04T22:50:00Z
const WEEK_RESET = 1796925600; // 2026-12-10T18:00:00Z
// The event the guided test's run carried, trimmed to what the parser reads.
const event = (o: { status?: string; type?: string; five?: number; week?: number; fiveStatus?: string; weekStatus?: string } = {}) => ({
  type: "rate_limit_event",
  rate_limit_info: {
    status: o.status ?? "allowed_warning",
    resetsAt: WEEK_RESET,
    rateLimitType: o.type ?? "seven_day",
    utilization: o.week ?? 0.26,
    overageStatus: "rejected",
    unifiedWindows: {
      five_hour: { utilization: o.five ?? 0.01, resetsAt: FIVE_RESET, status: o.fiveStatus ?? "allowed" },
      seven_day: { utilization: o.week ?? 0.26, resetsAt: WEEK_RESET, status: o.weekStatus ?? "allowed" },
    },
  },
});
const asRow = (e: unknown) => ({ id: "r", at: new Date("2026-12-04T18:00:23Z"), source: "stream", runId: null, ...parseRateLimit(e)! }) as never;
const hold = (v: ReturnType<typeof planView>) => capacityHold({ plan: v, running: 0, maxConcurrent: 2, now });

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;
before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
});
after(async () => {
  await close?.();
  await raw?.end();
});

test("PLA-264: the parser keeps which window warned and whether every window said «allowed»", () => {
  const r = parseRateLimit(event())!;
  assert.equal(r.status, "allowed_warning");
  assert.equal(r.warningWindow, "seven_day");
  assert.equal(r.windowsAllowed, true);
  assert.equal(r.sevenDayPct, 26);
  assert.equal(r.fiveHourPct, 1);
  assert.equal(parseRateLimit(event({ weekStatus: "rejected" }))!.windowsAllowed, false);
  assert.equal(parseRateLimit(event({ status: "allowed" }))!.warningWindow, null);
});

test("PLA-264: a weekly warning below the guard holds nothing", () => {
  const v = planView(asRow(event()), 70, now);
  assert.equal(v.state, "ok");
  assert.equal(v.hold_until, null);
  assert.equal(v.warning_window, "seven_day");
  assert.equal(hold(v), null);
});

test("PLA-264: a warning at or over the guard holds, until that window's reset", () => {
  const week = planView(asRow(event({ week: 0.7 })), 70, now);
  assert.equal(week.state, "stopped");
  assert.equal(week.hold_until, "2026-12-10T18:00:00.000Z", "the week's reset, not the five-hour one");
  assert.equal(hold(week)?.startsAt?.toISOString(), "2026-12-10T18:00:00.000Z");
  assert.equal(planGuardSummary(week), "skipped: plan guard (status allowed_warning seven_day, resetsAt 2026-12-10T18:00:00.000Z)");
  const banner = ui.planBannerText(week, "America/Mexico_City", "es") as string;
  assert.match(banner, /^70\s?% · la semana pasó el guardia · no arrancan corridas nuevas hasta /);
  assert.match(banner, /10 de dic, 12:00/);

  const five = planView(asRow(event({ type: "five_hour", five: 0.8 })), 70, now);
  assert.equal(five.state, "stopped");
  assert.equal(five.hold_until, "2026-12-04T22:50:00.000Z");
});

test("PLA-264: a window that is not «allowed» holds, whatever the figure", () => {
  const v = planView(asRow(event({ weekStatus: "rejected" })), 70, now);
  assert.equal(v.state, "stopped");
  assert.ok(hold(v));
});

test("PLA-264: a reading that does not say which window warned stops as before; the guard setting is the owner's", () => {
  const old = { ...(asRow(event()) as object), warningWindow: null, windowsAllowed: null } as never;
  assert.equal(planView(old, 70, now).state, "stopped");
  // The same weekly 26 % holds once the owner sets his guard at or under it.
  assert.equal(planView(asRow(event()), 25, now).state, "stopped");
});

test("PLA-264: the reading keeps the window through the database, so the next stream cannot re-trigger a pause below the guard", async () => {
  await recordReading(db, { ...parseRateLimit(event())!, source: "stream" , at: new Date("2026-12-04T18:00:23Z") });
  const row = await lastReading(db);
  assert.equal(row?.warningWindow, "seven_day");
  assert.equal(row?.windowsAllowed, true);
  assert.equal(planView(row, 70, now).state, "ok");
});
