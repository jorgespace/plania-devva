// PLA-297: a step's «Historia» never shows a raw event name. Every event type the server writes (emit("…"), a type:
// "…" literal on an events insert, an event constant in src/) is either a plain sentence (HISTORIA_LINES) or hidden (HISTORIA_HIDDEN); a new type that is neither fails here.
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const etapas = (await import(new URL("../ui/src/lib/etapas.ts", import.meta.url).href)) as Record<string, any>;
const h = (await import(new URL("../ui/src/lib/historia.ts", import.meta.url).href)) as Record<string, any>;

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith(".ts") ? [join(dir, f)] : []));
const emitted = new Set<string>();
// Constants named like an event that are not one (stored keys, file names, service names).
const NOT_EVENTS = new Set(["night.awake", "build.json", "night.last_tick", "com.plania.server", "release.json", "owner.totp", "plania.service", "update.last", "qa.lane", "qa.return", "light.sync", "light.ideas", "light.answers",
  // This fork: the container's name for the machine, an old event only read, and domain events (rows of another table).
  "host.docker.internal", "approval.archived", "run.started", "run.ended", "change.delivered", "change.landed"]);
const EVENT_SHAPES = [
  /emit\(\s*"([a-z_]+\.[a-z_.]+)"/g, // emit("x.y", …)
  /\btype:\s*"([a-z_]+\.[a-z_.]+)"/g, // db.insert(events).values({ type: "x.y" })
  /\btype:\s*[^,"]+\?\s*"([a-z_]+\.[a-z_.]+)"\s*:\s*"([a-z_]+\.[a-z_.]+)"/g, // type: pass ? "a.b" : "c.d"
  /emit\(\s*[^,"]+\?\s*"([a-z_]+\.[a-z_.]+)"\s*:\s*"([a-z_]+\.[a-z_.]+)"/g,
  /\bconst [A-Z_]+ = "([a-z_]+\.[a-z_.]+)"/g, // const DELIVERED = "stage.delivered"
  /"(?:probador|pr|verify|qa)\.[a-z_]+"/g,
];
for (const f of files(fileURLToPath(new URL("../src", import.meta.url)))) {
  const text = readFileSync(f, "utf8");
  for (const re of EVENT_SHAPES) for (const m of text.matchAll(re)) for (const t of m.length > 1 ? m.slice(1) : [m[0].slice(1, -1)]) if (t && !NOT_EVENTS.has(t)) emitted.add(t);
}

test("every event type the server emits has a plain line or is hidden", () => {
  assert.ok(emitted.size > 50, `found ${emitted.size} event types`);
  const missing = [...emitted].filter((t) => !(t in h.HISTORIA_LINES) && !h.HISTORIA_HIDDEN.has(t));
  assert.deepEqual(missing, [], "give each a line in HISTORIA_LINES or add it to HISTORIA_HIDDEN (ui/src/lib/historia.ts)");
  const both = Object.keys(h.HISTORIA_LINES).filter((t) => h.HISTORIA_HIDDEN.has(t));
  assert.deepEqual(both, []);
});

test("the lines are plain words, never an event name", () => {
  for (const [type, line] of Object.entries(h.HISTORIA_LINES) as [string, (w: unknown, p: unknown) => string][]) {
    for (const lang of ["es", "en"] as const) {
      const text = line(h.HISTORIA_WORDS[lang], {}) as string;
      assert.ok(text.trim().length > 0, type);
      assert.ok(!/\b[a-z_]+\.[a-z_]+\b/.test(text), `${type} (${lang}) reads like an event name: ${text}`);
    }
  }
});

test("the step from the screenshot reads in plain Spanish", () => {
  const line = (type: string, payload: Record<string, unknown> = {}) => h.historiaLine({ type, payload }, etapas.statusWord, "es");
  assert.equal(line("task.areas_touched", { files: ["a.ts"] }), null);
  assert.equal(line("footprint.declared"), null);
  assert.equal(line("wake.queued"), null);
  assert.equal(line("claim.acquired"), "Alguien del equipo empezó a trabajarlo.");
  assert.equal(line("task.updated"), "Se editó lo que pide.");
  assert.equal(line("note", { text: "Faltan los pósters." }), "Faltan los pósters.");
  assert.equal(line("task.status", { to: "Ready" }), `Pasó a ${etapas.statusWord("Ready")}`);
  assert.doesNotMatch(line("task.status", { to: "Ready" }), /Ready/);
  // The reviewer's cases: a failed run, an unchecked item, a branch-only edit.
  assert.equal(line("verify.done", { pass: false }), "Sus pruebas fallaron.");
  assert.equal(line("verify.done", { pass: true }), "Sus pruebas pasaron.");
  assert.equal(line("check.set", { text: "Se ve en el teléfono", done: false }), "«Se ve en el teléfono» dejó de contar como cumplido.");
  assert.equal(line("check.set", { text: "Se ve en el teléfono", done: true }), "Se cumplió «Se ve en el teléfono».");
  assert.equal(line("probador.pass", { ok: false }), "Las fotos de la entrega no se pudieron tomar.");
  assert.equal(line("qa.failed"), "QA lo revisó y encontró fallas.");
  assert.equal(line("task.updated", { changes: { branch: [null, "x"] } }), null);
  assert.equal(line("task.updated", { changes: { owner_agent: [null, "taller"] } }), "Se le asignó a alguien del equipo.");
  assert.equal(line("task.updated", { changes: { pr_url: [null, "https://x"] } }), "Se abrió el cambio para revisarlo.");
  assert.equal(line("task.updated", { changes: { blocked_by: [null, ["X-1"]] } }), "Quedó esperando algo antes de seguir.");
  assert.equal(line("something.new"), null, "an unknown type is hidden, never shown raw");
  assert.equal(line("footprint.declared", { note: "x" }), null, "a hidden type stays hidden even with a note");
});
