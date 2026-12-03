// PLA-I3-15 «Cuándo me pregunta», the pure parts: the kinds of work and their classifier, the levels' parser and the
// level that holds, the offer from facts, the price layers, and the owner's words (ui/src/lib/cuando-pregunta.ts).
// No store, no browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, type ChangeFacts } from "../src/asking/kinds.js";
import { ASK_LEVELS, FIXED_KINDS, OFFER_AFTER, SAMPLE_RATE, WORK_KINDS, effectiveLevel, nextLighter, parseAskingSettings, storedLevel } from "../src/asking/levels.js";
import { offersFrom } from "../src/asking/offers.js";
import { knownTokens, layerOf } from "../src/asking/price.js";
import { LANDING_HOLDS } from "../src/asking/landing-check.js";
import { SCENARIOS_REASON } from "../src/world/admission.js";
import * as ui from "../ui/src/lib/cuando-pregunta.js";

const facts = (patch: Partial<ChangeFacts> = {}): ChangeFacts => ({ workType: "code", cambio: "se_ve", title: "Lista de casas", scope: "Muestra las casas en una lista.", files: ["src/components/HouseList.tsx"], ...patch });

test("I3-15: one short fixed list of kinds; the four fixed kinds are part of it", () => {
  assert.deepEqual([...WORK_KINDS], ["screen", "behaviour", "internal", "research", "payments", "deleting_data", "sign_in", "releases"]);
  assert.deepEqual([...FIXED_KINDS], ["payments", "deleting_data", "sign_in", "releases"]);
  assert.deepEqual([...ASK_LEVELS], ["always", "at_end", "on_failure"]);
  assert.equal(OFFER_AFTER, 10);
  assert.equal(SAMPLE_RATE, 0.2);
});

test("I3-15: the base kind comes from work_type and what the diff changes", () => {
  assert.equal(classify(facts()).kind, "screen");
  assert.equal(classify(facts({ cambio: null })).kind, "screen", "unknown cambio counts as visible");
  assert.equal(classify(facts({ cambio: "se_comporta", files: ["src/jobs/mail.ts"] })).kind, "behaviour");
  assert.equal(classify(facts({ cambio: "no_se_ve", files: ["src/lib/format.ts"] })).kind, "internal");
  assert.equal(classify(facts({ workType: "research", files: null })).kind, "research");
  assert.equal(classify(facts({ workType: "decision-needed", files: null })).unsure, null, "non-code work needs no files");
  const ops = classify(facts({ workType: "ops", files: ["scripts/backup.sh"] }));
  assert.equal(ops.kind, "releases", "ops counts as releases");
  assert.ok(ops.fixed.includes("releases"));
});

test("I3-15 #2: the fixed kinds are found conservatively: files, SQL, migrations and the ticket's words", () => {
  const k = (patch: Partial<ChangeFacts>) => classify(facts(patch));
  assert.equal(k({ files: ["src/checkout/PaymentForm.tsx"] }).kind, "payments");
  assert.equal(k({ files: ["app/api/stripe/webhook.ts"] }).kind, "payments");
  assert.equal(k({ title: "Cobrar con tarjeta" }).kind, "payments");
  assert.equal(k({ files: ["src/auth/session.ts"] }).kind, "sign_in");
  assert.equal(k({ files: ["src/components/LoginButton.tsx"] }).kind, "sign_in", "camelCase names are split");
  assert.equal(k({ title: "Iniciar sesión con Google" }).kind, "sign_in");
  assert.equal(k({ title: "Reset password" }).kind, "sign_in");
  assert.equal(k({ files: ["db/migrations/0004.sql"], sqlText: () => "alter table casas drop column precio;" }).kind, "deleting_data");
  assert.equal(k({ files: ["db/migrations/0004.sql"], sqlText: () => "delete from casas where id = 1;" }).kind, "deleting_data");
  assert.equal(k({ files: ["db/migrations/0004.sql"], sqlText: () => null }).kind, "deleting_data", "an unread SQL file counts as deleting data");
  assert.equal(k({ files: ["db/migrations/0004.sql"] }).kind, "deleting_data", "no reader at all: unread");
  assert.equal(k({ files: ["db/migrations/0004.sql"], sqlText: () => "create table fotos (id int);" }).kind, "screen", "adding a table is not deleting");
  assert.equal(k({ files: ["prisma/migrations/2026/migration.ts"] }).kind, "deleting_data", "a migration that is not plain SQL");
  assert.equal(k({ files: ["src/jobs/purge-old.ts"] }).kind, "deleting_data");
  assert.equal(k({ title: "Borrar cuentas viejas" }).kind, "deleting_data");
  assert.equal(k({ files: [".github/workflows/deploy.yml"] }).kind, "releases");
  assert.equal(k({ files: ["vercel.json"] }).kind, "releases");
  assert.equal(k({ title: "Publicar la versión 2" }).kind, "releases");
  // More than one: the first in the fixed order names it, every one is kept.
  const two = k({ files: ["src/auth/login.ts", "src/billing/invoice.ts"] });
  assert.equal(two.kind, "payments");
  assert.deepEqual(two.fixed, ["payments", "sign_in"]);
  assert.equal(two.base, "screen");
  // Ordinary words and files stay ordinary.
  for (const f of ["src/components/Payload.tsx", "src/lib/author.ts", "src/components/Dropdown.tsx"]) assert.deepEqual(k({ files: [f] }).fixed, [], f);
});

test("I3-15 #2: a code change whose files are unknown is unsure, and keeps «Siempre»", () => {
  const c = classify(facts({ files: null }));
  assert.equal(c.unsure, "files_unknown");
  assert.deepEqual(effectiveLevel({ asking: { levels: { screen: "at_end" } }, world: { on: true } }, c), { level: "always", stored: "at_end", ignored: "unsure" });
});

test("I3-15 #2: the parser refuses a fixed kind below always, an unknown kind and an unknown level", () => {
  assert.deepEqual(parseAskingSettings({ levels: { screen: "on_failure", internal: "at_end", payments: "always" } }), { ok: true, settings: { levels: { screen: "on_failure", internal: "at_end", payments: "always" } } });
  for (const k of FIXED_KINDS) {
    for (const lv of ["at_end", "on_failure"]) {
      const r = parseAskingSettings({ levels: { [k]: lv } });
      assert.equal(r.ok, false, `${k} ${lv}`);
      assert.equal(!r.ok && r.field, `settings.asking.levels.${k}`);
    }
  }
  assert.equal(parseAskingSettings({ levels: { recetas: "always" } }).ok, false);
  assert.equal(parseAskingSettings({ levels: { screen: "nunca" } }).ok, false);
  assert.equal(parseAskingSettings({ other: 1 }).ok, false);
  assert.equal(parseAskingSettings([]).ok, false);
  assert.deepEqual(parseAskingSettings({}), { ok: true, settings: {} });
});

test("I3-15 #2: the level that holds: nothing set is always; a fixed kind stored lighter is ignored; on_failure needs the world", () => {
  const screen = classify(facts());
  assert.deepEqual(effectiveLevel({}, screen), { level: "always", stored: "always", ignored: null }, "defaults preserve today");
  assert.deepEqual(effectiveLevel(undefined, screen), { level: "always", stored: "always", ignored: null });
  assert.equal(storedLevel({ asking: { levels: { screen: "bogus" as never } } }, "screen"), "always", "an odd stored value is always");
  assert.deepEqual(effectiveLevel({ asking: { levels: { screen: "on_failure" } }, world: { on: true } }, screen), { level: "on_failure", stored: "on_failure", ignored: null });
  assert.deepEqual(effectiveLevel({ asking: { levels: { screen: "on_failure" } } }, screen), { level: "at_end", stored: "on_failure", ignored: "world_off" });
  // A value written past the parser (straight into the store) for a fixed kind is ignored.
  const pay = classify(facts({ files: ["src/pay/charge.ts"] }));
  const bad = { asking: { levels: { payments: "on_failure", screen: "on_failure" } }, world: { on: true } } as never;
  assert.deepEqual(effectiveLevel(bad, pay), { level: "always", stored: "on_failure", ignored: "fixed_kind" });
  // A screen change that also touches sign-in: the screen's level is ignored.
  const both = classify(facts({ files: ["src/components/List.tsx", "src/auth/guard.ts"] }));
  assert.deepEqual(effectiveLevel({ asking: { levels: { screen: "on_failure" } }, world: { on: true } }, both), { level: "always", stored: "on_failure", ignored: "fixed_kind" });
});

test("I3-15 #3: the next lighter level; on_failure only with the world", () => {
  assert.equal(nextLighter("always", false), "at_end");
  assert.equal(nextLighter("at_end", false), null);
  assert.equal(nextLighter("at_end", true), "on_failure");
  assert.equal(nextLighter("on_failure", true), null);
});

test("I3-15 #3: the offer from facts: N clean accepts of a kind, withdrawn by a send-back, counted again after a switch; never a fixed kind", () => {
  const t = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n));
  const screen = classify(facts());
  const pay = classify(facts({ files: ["src/pay/a.ts"] }));
  const kindOf = new Map<string, ReturnType<typeof classify>>();
  const accepted: { key: string; at: Date }[] = [];
  for (let i = 1; i <= OFFER_AFTER; i++) {
    kindOf.set(`S-${i}`, screen);
    accepted.push({ key: `S-${i}`, at: t(i) });
    kindOf.set(`P-${i}`, pay);
    accepted.push({ key: `P-${i}`, at: t(i) });
  }
  const of = (f: Parameters<typeof offersFrom>[0], settings = {}, world = false) => Object.fromEntries(offersFrom(f, settings as never, world).map((o) => [o.kind, o])) as Record<(typeof WORK_KINDS)[number], ReturnType<typeof offersFrom>[number]>;
  const base = { accepted, sentBack: [], switched: new Map(), kindOf };
  assert.equal(of({ ...base, accepted: accepted.slice(0, 2 * OFFER_AFTER - 2) }).screen.offer, null, "N-1 is not enough");
  assert.equal(of(base).screen.offer, "at_end");
  assert.equal(of(base).screen.streak, OFFER_AFTER);
  assert.equal(of(base).payments.offer, null, "a fixed kind is never offered");
  assert.equal(of(base, { asking: { levels: { screen: "at_end" } } }).screen.offer, null, "at_end without the world has nothing lighter");
  assert.equal(of(base, { asking: { levels: { screen: "at_end" } } }, true).screen.offer, "on_failure");
  // A send-back of a screen delivery withdraws it and counts from zero; the sent-back ticket itself never counts.
  kindOf.set("S-X", screen);
  const sent = of({ ...base, sentBack: [{ key: "S-X", at: t(OFFER_AFTER) }] });
  assert.equal(sent.screen.offer, null);
  assert.equal(sent.screen.streak, 0);
  // A send-back of another kind does not touch it.
  assert.equal(of({ ...base, sentBack: [{ key: "P-1", at: t(OFFER_AFTER) }] }).screen.offer, "at_end");
  // A switch of the kind's level counts from zero too.
  assert.equal(of({ ...base, switched: new Map([["screen", t(5)]]) }).screen.streak, OFFER_AFTER - 5);
});

test("I3-15 #5: a run's layer and its known tokens; unknown is never a number", () => {
  const at = new Date(Date.UTC(2026, 11, 1));
  const first = new Date(at.getTime() + 60_000);
  const run = (role: string, reason: string | null, startedAt: Date) => ({ role, reason, startedAt, queuedAt: startedAt });
  assert.equal(layerOf(run("taller", null, at), first), "build");
  assert.equal(layerOf(run("taller", null, new Date(first.getTime() + 1)), first), "redo");
  assert.equal(layerOf(run("taller", null, new Date(first.getTime() + 1)), null), "build", "never delivered: build");
  assert.equal(layerOf(run("qa", SCENARIOS_REASON, at), first), "scenarios");
  assert.equal(layerOf(run("qa", "review", new Date(first.getTime() + 1)), first), "verify");
  assert.equal(knownTokens({ usageKnown: true, endedAt: at, tokensTotal: 1234 }), 1234);
  assert.equal(knownTokens({ usageKnown: false, endedAt: at, tokensTotal: 99 }), null);
  assert.equal(knownTokens({ usageKnown: true, endedAt: null, tokensTotal: 99 }), null, "a run still going is not a price yet");
});

// ---- The owner's words (ui/src/lib/cuando-pregunta.ts)

const layer = { tokens: 0, runs: 0, unknown: 0 };
const kindRead = (patch: Record<string, unknown>) => ({
  kind: "screen",
  fixed: false,
  level: "always",
  stored: "always",
  ignored: null,
  choices: ["always", "at_end"],
  streak: 3,
  needed: 10,
  offer: null,
  price: { kind: "screen", accepted: 0, layers: { build: layer, scenarios: layer, verify: layer, redo: layer }, per_accepted: { build: null, scenarios: null, verify: null, redo: null }, unknown_runs: 0 },
  ...patch,
});
const read = (kinds: Record<string, unknown>[]) => ({ project: "micasa", version: 1, world_on: false, offer_after: 10, sample_rate: 0.2, fixed: [...FIXED_KINDS], kinds, unknown_runs: 0 }) as never;

test("I3-15: the screen's words: kinds and levels in plain Spanish, the English beside them, every hold code said", () => {
  for (const lang of ["es", "en"] as const) {
    const w = ui.CUANDO_WORDS[lang];
    for (const k of WORK_KINDS) assert.ok(w.kinds[k], `${lang} ${k}`);
    for (const l of ASK_LEVELS) assert.ok(w.levels[l] && w.levelHelp[l], `${lang} ${l}`);
    for (const h of LANDING_HOLDS) assert.ok(ui.holdText(h, lang), `${lang} hold ${h}`);
  }
  assert.deepEqual(Object.values(ui.CUANDO_WORDS.es.levels), ["Siempre", "Al final", "Solo si falla"]);
  assert.equal(ui.holdText("nope", "es"), null);
  const all = JSON.stringify(ui.CUANDO_WORDS.es);
  assert.doesNotMatch(all, /PLA-|sandbox|plania2|jl\//, "no ticket keys, branch names or the word sandbox");
});

test("I3-15: kindRows: the fixed line, the world note, the offer with its button, the price with unknowns counted", () => {
  const [fixed, world, offered, priced] = ui.kindRows(
    read([
      kindRead({ kind: "payments", fixed: true, choices: [] }),
      kindRead({ kind: "internal", level: "at_end", stored: "on_failure", ignored: "world_off" }),
      kindRead({ kind: "screen", streak: 10, offer: "at_end" }),
      kindRead({ kind: "behaviour", price: { kind: "behaviour", accepted: 2, layers: { build: layer, scenarios: layer, verify: layer, redo: layer }, per_accepted: { build: 1500, scenarios: null, verify: 500, redo: null }, unknown_runs: 1 } }),
    ]),
    "es",
  );
  assert.equal(fixed!.label, "Pagos");
  assert.equal(fixed!.locked, "Siempre te pregunta: no se puede cambiar.");
  assert.deepEqual(fixed!.choices, []);
  assert.equal(fixed!.offer, null);
  assert.match(world!.note!, /copia de prueba encendida/);
  assert.equal(world!.level, "Al final");
  assert.equal(offered!.offer!.button, "Pasar a «Al final»");
  assert.match(offered!.offer!.text, /Aceptaste 10 entregas seguidas de «Lo que se ve» sin pedir cambios/);
  assert.equal(priced!.price, "2,000 tokens por cambio aceptado");
  assert.deepEqual(priced!.layers.map((l) => l.value), ["1,500 tokens", "Sin datos todavía", "500 tokens", "Sin datos todavía"]);
  assert.equal(priced!.unknown, "1 corrida sin datos de uso");
  const [en] = ui.kindRows(read([kindRead({ kind: "screen", streak: 10, offer: "at_end" })]), "en");
  assert.equal(en!.offer!.button, "Switch to «At the end»");
  assert.equal(en!.price, "No data yet");
});
