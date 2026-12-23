// PLA-I80-1: El mando's registry: which actions each kind and status allows, and the reason for each disallowed one.
import assert from "node:assert/strict";
import { test } from "node:test";

const m = (await import(new URL("../ui/src/lib/mando.ts", import.meta.url).href)) as typeof import("../ui/src/lib/mando.js");
const { MANDO_WORDS } = (await import(new URL("../ui/src/lib/mando-words.ts", import.meta.url).href)) as typeof import("../ui/src/lib/mando-words.js");
const w = MANDO_WORDS.es;

type Item = import("../ui/src/lib/mando.js").MandoItem;
const item = (x: Partial<Item>): Item => ({ key: "X-1", kind: "ticket", title: "T", status: "Ready", priority: "P2", version: 1, ...x });
const ids = (i: Item) => m.actionsOf(i, "es").map((a) => a.id);
const why = (i: Item, id: string) => {
  const a = m.actionsOf(i, "es").find((x) => x.id === id);
  return a ? a.why : "absent";
};
const chip = (i: Item, s: string) => m.chipsOf(i, "es").find((c) => c.status === s);

test("an open item offers Descartar, a closed one Reabrir, never both", () => {
  for (const kind of ["ticket", "initiative", "idea"] as const) {
    const open = ids(item({ kind, status: kind === "idea" ? "Open" : kind === "initiative" ? "Active" : "Ready" }));
    assert.ok(open.includes("discard") && !open.includes("reopen"), kind);
    for (const status of ["Done", "Won't do"]) {
      const closed = ids(item({ kind, status }));
      assert.ok(closed.includes("reopen") && !closed.includes("discard"), `${kind} ${status}`);
      assert.deepEqual(closed, ["copy", "reopen"], `${kind} ${status}: only copy and reopen`);
      assert.deepEqual(m.chipsOf(item({ kind, status }), "es"), [], "no status chips once closed");
    }
  }
});

test("each kind gets its own actions: ideas have no order, chips or priority", () => {
  assert.deepEqual(ids(item({ kind: "ticket" })), ["first", "postpone", "wait", "note", "edit", "date", "move", "copy", "discard"]);
  assert.deepEqual(ids(item({ kind: "initiative", status: "Active" })), ["first", "postpone", "note", "edit", "copy", "discard"]);
  assert.deepEqual(ids(item({ kind: "idea", status: "Open" })), ["note", "edit", "copy", "discard"]);
  assert.deepEqual(m.chipsOf(item({ kind: "idea", status: "Open" }), "es"), []);
  assert.equal(m.hasPriority(item({ kind: "ticket" })), true);
  assert.equal(m.hasPriority(item({ kind: "initiative", status: "Active" })), false);
  assert.equal(m.hasPriority(item({ kind: "ticket", status: "Won't do" })), false);
});

test("Hacer primero and Aplazar: allowed on a Ready step, dimmed with their reason elsewhere", () => {
  assert.equal(why(item({ status: "Ready" }), "first"), null);
  assert.equal(why(item({ status: "Backlog" }), "first"), w.why.firstNotReady);
  assert.equal(why(item({ status: "Ready" }), "postpone"), null);
  assert.equal(why(item({ status: "In progress" }), "postpone"), w.why.postponeNotReady);
  const ini = item({ kind: "initiative", status: "Active", children: [{ key: "I-1", status: "Done" }, { key: "I-2", status: "Backlog" }] });
  assert.equal(why(ini, "first"), w.why.firstNoStep);
  const ready = { ...ini, children: [...ini.children!, { key: "I-3", status: "Ready" }] };
  assert.equal(why(ready, "first"), null);
  assert.equal(m.firstStep(ready), "I-3");
  assert.equal(why(item({ kind: "initiative", status: "On hold" }), "postpone"), w.why.postponeHeld);
  assert.equal(m.postponeTo("initiative"), "On hold");
  assert.equal(m.postponeTo("ticket"), "Backlog");
});

test("a step's chips: Done only once delivered, nothing but Done once on main, Blocked asks for a note", () => {
  assert.equal(chip(item({ status: "Ready" }), "Done")!.why, w.why.doneTooSoon);
  assert.equal(chip(item({ status: "In review" }), "Done")!.why, null);
  assert.equal(chip(item({ status: "Merged" }), "Ready")!.why, w.why.landed);
  assert.equal(chip(item({ status: "Merged" }), "Done")!.why, null);
  assert.equal(chip(item({ status: "Needs owner" }), "Blocked")!.why, w.why.blockFrom);
  const b = chip(item({ status: "Ready" }), "Blocked")!;
  assert.equal(b.asks, "note");
  assert.equal(b.label, w.blockChip);
  assert.equal(chip(item({ status: "Ready" }), "Ready")!.on, true);
});

test("an initiative is Done only once its steps are closed; the reason counts them", () => {
  const ini = item({ kind: "initiative", status: "Active", children: [{ key: "I-1", status: "Merged" }, { key: "I-2", status: "Ready" }, { key: "I-3", status: "Done" }] });
  assert.equal(chip(ini, "Done")!.why, w.why.stepsOpen(2));
  assert.equal(chip({ ...ini, children: [{ key: "I-3", status: "Done" }] }, "Done")!.why, null);
});

test("discarding an initiative discards its open steps and closes the ones already on main as done", () => {
  const ini = item({ kind: "initiative", status: "Active", children: [{ key: "I-1", status: "Merged" }, { key: "I-2", status: "Ready" }, { key: "I-3", status: "Done" }, { key: "I-4", status: "In progress" }, { key: "I-5", status: "Won't do" }] });
  assert.deepEqual(m.stepsOf(ini), { discard: ["I-2", "I-4"], done: ["I-1"] });
  assert.deepEqual(m.stepsOf(item({ kind: "initiative" })), { discard: [], done: [] });
});

test("a step on main with open checks holds the initiative's discard, named in the reason", () => {
  const ini = item({ kind: "initiative", status: "Active", children: [{ key: "I-1", status: "Merged", open_checks: 1 }, { key: "I-2", status: "Ready", open_checks: 2 }] });
  assert.deepEqual(m.stuckLanded(ini), ["I-1"]);
  assert.equal(why(ini, "discard"), w.why.landedChecks("I-1"));
  const closed = { ...ini, children: [{ key: "I-1", status: "Merged", open_checks: 0 }, { key: "I-2", status: "Ready", open_checks: 2 }] };
  assert.deepEqual(m.stuckLanded(closed), []);
  assert.equal(why(closed, "discard"), null);
  assert.equal(why(item({ kind: "ticket", status: "Merged" }), "discard"), null, "a step itself may always be discarded");
});

test("Reabrir puts each kind back at its start; a reason must be one real line", () => {
  assert.equal(m.reopenTo("ticket"), "Backlog");
  assert.equal(m.reopenTo("initiative"), "Planning");
  assert.equal(m.reopenTo("idea"), "Open");
  assert.equal(m.reasonOk("  "), false);
  assert.equal(m.reasonOk("Ya no aplica"), true);
  assert.equal(m.reasonOk("x".repeat(501)), false);
});

test("the menu's keys find their action, only while it is offered", () => {
  assert.equal(m.keyOf(item({}), "d", "es")?.id, "discard");
  assert.equal(m.keyOf(item({ status: "Done" }), "d", "es"), null);
  assert.equal(m.keyOf(item({ status: "Done" }), "r", "es")?.id, "reopen");
  const keys = m.actionsOf(item({}), "es").map((a) => a.key);
  assert.equal(new Set(keys).size, keys.length, "no two actions share a key");
});

test("both languages name every status, action and reason", () => {
  for (const lang of ["es", "en"] as const) {
    const x = MANDO_WORDS[lang];
    for (const s of ["Backlog", "Ready", "Blocked", "Done", "Planning", "Active", "On hold", "Won't do", "Open"]) assert.ok(x.status[s], `${lang} ${s}`);
    for (const a of m.actionsOf(item({}), lang).concat(m.actionsOf(item({ status: "Done" }), lang))) assert.ok(a.label && a.label !== a.id, `${lang} ${a.id}`);
  }
});

// ---- PLA-I80-2: several at once.
test("shift+click takes the range in the list's order, both ways; a plain click toggles one", () => {
  const order = ["A", "B", "C", "D", "E"];
  assert.deepEqual(m.rangeOf(order, "B", "D"), ["B", "C", "D"]);
  assert.deepEqual(m.rangeOf(order, "D", "B"), ["B", "C", "D"]);
  assert.deepEqual(m.rangeOf(order, null, "C"), ["C"]);
  assert.deepEqual(m.rangeOf(order, "Z", "C"), ["C"], "an anchor that left the list starts a new range");
  assert.deepEqual(m.rangeOf(order, "A", "Z"), []);
  const s1 = m.pick(new Set(["A"]), ["B", "C", "D"], true);
  assert.deepEqual([...s1].sort(), ["A", "B", "C", "D"]);
  const s2 = m.pick(new Set(["A", "B"]), ["B"], false);
  assert.deepEqual([...s2], ["A"]);
  assert.deepEqual([...m.pick(s1, ["A", "B"], true)].sort(), ["A", "B", "C", "D"], "a range never unchooses");
});

test("the bar checks each item against the same rules before writing, with the same reasons", () => {
  assert.equal(m.bulkWhy(item({ status: "Ready" }), "discard", "es"), null);
  assert.equal(m.bulkWhy(item({ status: "Won't do" }), "discard", "es"), w.why.closed);
  assert.equal(m.bulkWhy(item({ status: "Backlog" }), "postpone", "es"), w.why.postponeNotReady);
  assert.equal(m.bulkWhy(item({ kind: "idea", status: "Open" }), "postpone", "es"), w.why.notForKind);
  assert.equal(m.bulkWhy(item({ kind: "initiative", status: "Active" }), "priority", "es"), w.why.noPriority);
  assert.equal(m.bulkWhy(item({ status: "In progress" }), "priority", "es"), null);
  const stuck = item({ kind: "initiative", status: "Active", children: [{ key: "I-1", status: "Released", open_checks: 2 }] });
  assert.equal(m.bulkWhy(stuck, "discard", "es"), w.why.landedChecks("I-1"));
});

test("the bar's line counts what changed and the steps that went with it", () => {
  assert.equal(m.bulkLine("discard", { changed: ["A", "B", "C"], failed: [] }, 3, "es"), "3 descartados, 3 pasos con ellos.");
  assert.equal(m.bulkLine("discard", { changed: ["A"], failed: [{ key: "B", why: "x" }] }, 0, "es"), "1 descartado.");
  assert.equal(m.bulkLine("postpone", { changed: ["A", "B"], failed: [] }, 0, "en"), "2 postponed.");
});

// ---- PLA-I80-3
test("a step waits on any other open step or initiative, never itself or its own initiative; it moves to another open initiative", () => {
  const all = [
    { key: "I1", kind: "initiative", title: "", status: "Active", parent_key: null },
    { key: "I1-1", kind: "ticket", title: "", status: "Ready", parent_key: "I1" },
    { key: "I1-2", kind: "ticket", title: "", status: "Done", parent_key: "I1" },
    { key: "I2", kind: "initiative", title: "", status: "Planning", parent_key: null },
    { key: "I3", kind: "initiative", title: "", status: "Won't do", parent_key: null },
    { key: "X-1", kind: "ticket", title: "", status: "Backlog", parent_key: null },
    { key: "IDEA1", kind: "idea", title: "", status: "Open", parent_key: null },
  ];
  assert.deepEqual(m.waitChoices(all, { key: "I1-1", parent_key: "I1" }).map((x) => x.key), ["I2", "X-1"]);
  assert.deepEqual(m.moveChoices(all, { parent_key: "I1" }).map((x) => x.key), ["I2"]);
  assert.deepEqual(m.moveChoices(all, { parent_key: null }).map((x) => x.key), ["I1", "I2"], "a loose step can join any open initiative");
  assert.equal(m.dateOk("2026-12-24"), true);
  assert.equal(m.dateOk("24/12/2026"), false);
  assert.equal(m.dateOk("2026-13-40"), false);
  assert.equal(m.keyOf(item({}), "m", "es")?.id, "move");
  assert.equal(m.keyOf(item({ kind: "initiative", status: "Active" }), "m", "es"), null, "an initiative does not move");
});

test("PLA-I88-1: a promoted idea's Descartar says what it became; an open idea of any origin can be discarded", () => {
  assert.equal(why(item({ kind: "idea", status: "Open" }), "discard"), null);
  assert.equal(why(item({ kind: "idea", status: "Open", promoted_to: "X-I9" }), "discard"), "Esta idea ya pasó a ser X-I9: ciérrala desde ahí.");
  assert.equal(m.bulkWhy(item({ kind: "idea", status: "Open", promoted_to: "X-I9" }), "discard", "es"), w.why.promoted("X-I9"));
});

test("PLA-288: a Descartar refused as PEDIDO_NOT_FOUND has its own words in both languages, not the generic «No se pudo»", () => {
  for (const lang of ["es", "en"] as const) {
    const said = MANDO_WORDS[lang].refused.PEDIDO_NOT_FOUND;
    assert.ok(said, lang);
    assert.notEqual(said, MANDO_WORDS[lang].failed, lang);
  }
});
