// PLA-I108-7: the hours on the screen are the machine's own when PLANIA_TZ is unset (they were UTC: a Mac at UTC-6
// showed 05:44 at 23:44), and PLANIA_TZ's when it is set.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FALLBACK_TZ, machineTz, screenTz } from "../src/locale.js";

// The timeline's own label (hmOf in ui/src/lib/ficha-tiempo.ts, which the server's type-check cannot import): an
// hour and minute in the zone the server hands the screen, which is screenTz().
const hmOf = (t: number, timeZone: string) => new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(t));

const AT = Date.parse("2026-12-13T05:44:00Z"); // 23:44 the evening before at UTC-6

/** Run with this process's clock set to a zone, the way the system setting (or TZ) sets it. */
function withMachineZone<T>(zone: string, fn: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

test("check 1: without PLANIA_TZ the screen's hours are in the machine's zone, not UTC", () => {
  withMachineZone("America/Mexico_City", () => {
    assert.equal(machineTz(), "America/Mexico_City");
    const zone = screenTz({});
    assert.equal(zone, "America/Mexico_City");
    assert.equal(hmOf(AT, zone), "23:44", "the timeline's label is the local hour");
    assert.notEqual(hmOf(AT, zone), hmOf(AT, "UTC"));
  });
  withMachineZone("Asia/Tokyo", () => assert.equal(hmOf(AT, screenTz({})), "14:44"));
  // An empty or blank variable is unset.
  assert.equal(screenTz({ PLANIA_TZ: "  " }, () => "Europe/Madrid"), "Europe/Madrid");
  // A machine that cannot say its zone: UTC, as before.
  assert.equal(screenTz({}, () => FALLBACK_TZ), "UTC");
});

test("check 2: with PLANIA_TZ set it is respected, whatever the machine's zone", () => {
  withMachineZone("America/Mexico_City", () => {
    const zone = screenTz({ PLANIA_TZ: "Europe/Madrid" });
    assert.equal(zone, "Europe/Madrid");
    assert.equal(hmOf(AT, zone), "06:44");
    assert.equal(screenTz({ PLANIA_TZ: "UTC" }), "UTC", "UTC is still a choice");
    assert.equal(hmOf(AT, screenTz({ PLANIA_TZ: "UTC" })), "05:44");
  });
});
