// Plania Light: text cleaning, the fail-closed check and the signature. Pure: no database, no network.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { CUT, cleanText, finalCheck, githubUrlOrNull } from "../src/light/clean.js";
import { isLightConfig, lightConfig, signedHeaders } from "../src/light/sign.js";

const GH = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

test("light: a title keeps its words and loses secrets, personal data and URLs that are not github.com", () => {
  const t = cleanText(`Arreglar login ${GH} ver https://evil.example.net/x?a=1 y https://github.com/o/r/pull/3 tarjeta 4111 1111 1111 1111 correo ana@empresa.mx`, 200);
  assert.ok(t.startsWith("Arreglar login"), t);
  assert.ok(!t.includes(GH), t);
  assert.ok(!t.includes("evil.example.net"), t);
  assert.ok(t.includes("https://github.com/o/r/pull/3"), t);
  assert.ok(!t.includes("4111"), t);
  assert.ok(!t.includes("ana@empresa.mx"), t);
  assert.deepEqual(finalCheck({ t }), []);
});

test("light: a known secret value is cut wherever it sits; lines are one line and cut to their length", () => {
  const known = ["s3cr3t-value-of-plania-xyz"];
  const t = cleanText("antes s3cr3t-value-of-plania-xyz\n\ndespués", 200, known);
  assert.equal(t, `antes ${CUT} después`);
  assert.equal(cleanText("x".repeat(500), 200).length, 200);
  assert.ok(cleanText("😀".repeat(150), 200).length <= 200);
  assert.ok(!/[\uD800-\uDBFF]…$/.test(cleanText(`${"x".repeat(198)}😀😀`, 200)));
  assert.ok(cleanText("x".repeat(500), 200).endsWith(CUT));
  assert.equal(githubUrlOrNull("https://github.com/o/r/pull/1"), "https://github.com/o/r/pull/1");
  assert.equal(githubUrlOrNull("https://github.com.evil.io/o/r/pull/1"), null);
  assert.equal(githubUrlOrNull("http://github.com/o/r/pull/1"), null);
});

test("light: the final check names the field and the rule, never the value", () => {
  const found = finalCheck({ projects: [{ title: "ok", data: { ideas: [{ title: `x ${GH}` }] } }], activity: [{ line: "ver https://intranet.local/x" }], id: "123e4567-e89b-12d3-a456-426614174000" }, ["plania-only-value-123"]);
  assert.deepEqual(found, [
    { field: "projects[0].data.ideas[0].title", rule: "github-pat" },
    { field: "activity[0].line", rule: "url-not-github" },
  ]);
  assert.ok(!JSON.stringify(found).includes(GH));
  assert.deepEqual(finalCheck({ a: "dice plania-only-value-123" }, ["plania-only-value-123"]), [{ field: "a", rule: "plania-known-secret" }]);
});

test("light: the signature is Light's: hex HMAC-SHA256 of timestamp.body, a 13-digit millisecond timestamp", () => {
  const secret = "k".repeat(40);
  const at = new Date("2026-12-14T10:00:00.000Z");
  const body = JSON.stringify({ a: 1 });
  const h = signedHeaders(secret, body, at);
  assert.equal(h["x-plania-timestamp"], "1797242400000");
  assert.match(h["x-plania-timestamp"]!, /^\d{13}$/);
  assert.equal(h["x-plania-signature"], createHmac("sha256", secret).update(`${h["x-plania-timestamp"]}.${body}`).digest("hex"));
});

test("light: off with neither variable; refused when half set, not https, short, or another secret's value", () => {
  assert.equal(lightConfig({}), null);
  assert.ok(!isLightConfig(lightConfig({ PLANIA_LIGHT_URL: "https://l.example.com" })));
  assert.ok(!isLightConfig(lightConfig({ PLANIA_LIGHT_URL: "http://l.example.com", PLANIA_LIGHT_SECRET: "k".repeat(40) })));
  assert.ok(!isLightConfig(lightConfig({ PLANIA_LIGHT_URL: "https://l.example.com", PLANIA_LIGHT_SECRET: "short" })));
  assert.ok(!isLightConfig(lightConfig({ PLANIA_LIGHT_URL: "https://l.example.com", PLANIA_LIGHT_SECRET: "k".repeat(40), SESSION_SECRET: "k".repeat(40) })));
  assert.deepEqual(lightConfig({ PLANIA_LIGHT_URL: "https://l.example.com/", PLANIA_LIGHT_SECRET: "k".repeat(40) }), { url: "https://l.example.com", secret: "k".repeat(40) });
  assert.ok(isLightConfig(lightConfig({ PLANIA_LIGHT_URL: "http://localhost:3000", PLANIA_LIGHT_SECRET: "k".repeat(40) })));
});
