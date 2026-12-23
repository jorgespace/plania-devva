// PLA-I98-2: a fixture every Plania lint rule fails once. Linted by test/i98-2-plania-rules.test.ts only.
declare const db: { insert(t: unknown): unknown; update(t: unknown): unknown; delete(t: unknown): unknown };
declare const tx: { insert(t: unknown): unknown };
declare const events: unknown;

export function writes() {
  db.insert(events); // write-through-writetx
  tx.insert(events); // fine: inside writeTx
}

export function tool() {
  throw new Error("free text"); // tool-error-only
}

export function clock() {
  return [new Date(), Date.now(), new Date("2026-01-01")]; // server-dates twice; a parsed date is fine
}

export const WORDS = {
  es: { title: "Lista PLA-I3-17", where: `en jl/pla-i3-17`, env: "el sandbox", ok: "Lista para cerrar" }, // three
};
