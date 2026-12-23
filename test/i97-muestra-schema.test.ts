// PLA-I97-5: runs learned the muestra's shapes by failing a photo pass minutes later and kept private notes about them
// ("follow is a CSS selector, never a bare path"; "datos is capped at 500"). The schema now says what it takes, a path
// in follow works in every spelling runs used, and the limits the server enforces are the schema's own: a test reads
// them out of the schema and fails when the two differ. No database.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { MUESTRA_LIM, followPath, muestraSchema, muestraSelectorIssue, parseMuestra } = await import("../src/captures/muestra.js");
const { followSelector } = await import("../src/captures/run.js");
const { SCHEMA_SIZED, checkSizes } = await import("../src/mcp/limits.js");

type Json = Record<string, any>;
const BASE = (): Json => ({
  frase: "La recepción ve las citas de mañana.",
  vistas: [{ key: "cita", label: "Ficha de una cita", path: "/panel", follow: "/panel/citas/", estado: "con una cita", scroll: "#citas", url: "/panel/citas/*", path_command: "echo /panel", acciones: [{ click: "Abrir" }, { fill: "#q", value: "Ana" }] }],
  pasos: ["Abre el panel", "Entra a una cita", "Revisa la hora"],
  datos: "insert into citas (id) values ('mia-1');",
});

describe("follow takes a path (PLA-I97-5)", () => {
  test("a path, a full URL and a path without its / all open the first link under that path", () => {
    for (const f of ["/panel/novias/", "http://localhost:3000/panel/novias/", "panel/novias/"]) {
      const m = parseMuestra({ ...BASE(), vistas: [{ key: "ficha", label: "Ficha", path: "/panel", follow: f }] });
      assert.ok(m.ok, f);
      if (!m.ok) continue;
      assert.equal(m.muestra.vistas[0]!.follow, "/panel/novias/", f);
      assert.equal(muestraSelectorIssue(m.muestra), null, f);
      assert.equal(followSelector(m.muestra.vistas[0]!.follow!), 'a[href^="/panel/novias/"]');
    }
  });

  test("a CSS selector stays a selector; a Playwright one is refused at finish with the fix, not at the photo", () => {
    for (const f of ["a.card", "nav a[href]", "#lista > a"]) assert.equal(followPath(f), f);
    const m = parseMuestra({ ...BASE(), vistas: [{ key: "ficha", label: "Ficha", path: "/panel", follow: 'a[href^="/panel/novias/"]:has-text("Ana")' }] });
    assert.ok(m.ok);
    if (m.ok) {
      const issue = muestraSelectorIssue(m.muestra)!;
      assert.equal(issue.field, "muestra.vistas.0.follow");
      assert.match(issue.hint, /follow takes a path that starts with \/ .* or a plain CSS selector/);
    }
  });
});

// Every maxLength / maxItems in the JSON schema the tool publishes, by dotted path ("vistas.label", "pasos").
function limits(schema: Json, at = ""): Map<string, { max: number; kind: "string" | "array" }> {
  const out = new Map<string, { max: number; kind: "string" | "array" }>();
  const walk = (s: Json, path: string) => {
    if (!s || typeof s !== "object") return;
    for (const alt of [...(s.anyOf ?? []), ...(s.oneOf ?? [])]) walk(alt, path);
    if (s.type === "string" && s.maxLength !== undefined) out.set(path, { max: s.maxLength, kind: "string" });
    if (s.type === "array") {
      if (s.maxItems !== undefined) out.set(path, { max: s.maxItems, kind: "array" });
      walk(s.items, `${path}[]`);
    }
    for (const [k, v] of Object.entries((s.properties ?? {}) as Json)) walk(v, path ? `${path}.${k}` : k);
  };
  walk(schema, at);
  return out;
}

// A string of n characters that is still valid where the field has a pattern.
const filler = (path: string, n: number) => (/(^|\.)(path|url|follow)$/.test(path) ? `/${"a".repeat(n - 1)}` : path.endsWith("path_command") ? `echo ${"a".repeat(n - 5)}` : "a".repeat(n));

// Puts value at a path like "vistas[].acciones[].click" inside a fresh muestra: lists take it on their first item,
// except an accion's fill and value, which live on the second (the fill one).
function withValue(path: string, value: string): Json {
  const m = BASE();
  const v = m.vistas[0];
  const where: Record<string, () => void> = {
    frase: () => (m.frase = value),
    datos: () => (m.datos = value),
    "pasos[]": () => (m.pasos[0] = value),
    "vistas[].acciones[].click": () => (v.acciones[0].click = value),
    "vistas[].acciones[].fill": () => (v.acciones[1].fill = value),
    "vistas[].acciones[].value": () => (v.acciones[1].value = value),
  };
  (where[path] ?? (() => (v[path.replace("vistas[].", "")] = value)))();
  return m;
}

describe("the limits the server enforces are the schema's (PLA-I97-5)", () => {
  const published = limits(z.toJSONSchema(muestraSchema, { io: "input" }) as Json);

  test("the schema publishes a limit for every text and list, and finish's description numbers are those limits", () => {
    const want: Record<string, number> = {
      frase: MUESTRA_LIM.frase,
      vistas: MUESTRA_LIM.vistas,
      "vistas[].label": MUESTRA_LIM.label,
      "vistas[].path": MUESTRA_LIM.path,
      "vistas[].url": MUESTRA_LIM.path,
      "vistas[].follow": MUESTRA_LIM.follow,
      "vistas[].estado": MUESTRA_LIM.estado,
      "vistas[].scroll": MUESTRA_LIM.scroll,
      "vistas[].path_command": MUESTRA_LIM.path_command,
      "vistas[].acciones": MUESTRA_LIM.acciones,
      "vistas[].acciones[].click": MUESTRA_LIM.click,
      "vistas[].acciones[].fill": MUESTRA_LIM.fill,
      "vistas[].acciones[].value": MUESTRA_LIM.fill,
      pasos: MUESTRA_LIM.pasos,
      "pasos[]": MUESTRA_LIM.paso,
      datos: MUESTRA_LIM.datos,
    };
    for (const [path, max] of Object.entries(want)) assert.equal(published.get(path)?.max, max, path);
  });

  for (const tool of ["finish", "deliver_stage"] as const) {
    test(`${tool}: a muestra at every published limit passes the size walk and the schema; one over is refused by the schema`, () => {
      for (const [path, { max, kind }] of published) {
        if (kind !== "string") continue;
        const at = withValue(path, filler(path, max));
        const over = withValue(path, filler(path, max + 1));
        const input = tool === "finish" ? { project: "p", key: "K-1", muestra: at } : { project: "p", key: "K-IDEA1", stage: "planning", data: { steps: [{ muestra: at }] } };
        assert.doesNotThrow(() => checkSizes(input, SCHEMA_SIZED[tool]), `${tool} ${path} at ${max}`);
        assert.ok(muestraSchema.safeParse(at).success, `${path} at ${max}: ${JSON.stringify(muestraSchema.safeParse(at).error?.issues[0])}`);
        assert.equal(muestraSchema.safeParse(over).success, false, `${path} at ${max + 1}`);
      }
    });
  }
});

// The stage data deliver_stage takes: the same guard. The size walk once capped data.approach at 500 under the
// schema's 2000 (PLA-I97-2).
describe("deliver_stage data: enforced limits are the schema's (PLA-I97-5)", () => {
  test("every text at its published limit passes the size walk", async () => {
    const { STAGE_SHAPES } = await import("../src/mcp/stage-docs.js");
    for (const [stage, shape] of Object.entries(STAGE_SHAPES)) {
      const published = limits(z.toJSONSchema(shape as z.ZodType, { io: "input", unrepresentable: "any" }) as Json);
      assert.ok(published.size > 0, stage);
      for (const [path, { max, kind }] of published) {
        if (kind !== "string" || path.includes("[]")) continue;
        assert.doesNotThrow(() => checkSizes({ project: "p", key: "K-IDEA1", stage, data: { [path]: "a".repeat(max) } }, SCHEMA_SIZED.deliver_stage), `${stage} ${path} at ${max}`);
      }
    }
  });
});
