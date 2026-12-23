// PLA-334: the note a step carries when Plania takes it from the product owner's run and gives it to Taller. The owner
// reads it on the step's card: plain words in both languages, no keys, no branch names, nothing for him to allow.
// Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LANGUAGES, words } from "../ui/src/lib/i18n.js";
import { PO_ENTREGA } from "../ui/src/lib/po-entrega-words.js";

const files = ["src/app/vista.tsx", "src/app/nueva.tsx"];

test("PLA-334 #4: the hand-over note says what happened and who delivers, in both languages", () => {
  const es = words(PO_ENTREGA, "es");
  assert.match(es.needsCode, /pasa a Taller/);
  assert.match(es.leftFiles(files), /pasa a Taller con esos cambios/);
  assert.match(es.leftFiles(files), /src\/app\/vista\.tsx, src\/app\/nueva\.tsx\.$/);
  const en = words(PO_ENTREGA, "en");
  assert.match(en.needsCode, /goes to Taller/);
  assert.match(en.leftFiles(files), /Files: src\/app\/vista\.tsx, src\/app\/nueva\.tsx\.$/);
});

test("PLA-334 #4: no key, no branch name, no word the owner does not use, and no permission to give", () => {
  for (const lang of LANGUAGES) {
    const w = words(PO_ENTREGA, lang);
    for (const text of [w.needsCode, w.leftFiles(files)]) {
      assert.doesNotMatch(text, /\b[A-Z]{2,}-\d+|\bjl\/|plania\/|\bbranch\b|\brama\b|sandbox|\bcommit|\bpush\b|\bPR\b/i, `${lang}: ${text}`);
    }
    // The run asked the owner to allow a push; the note says no permission is needed.
    assert.match(w.leftFiles(files), lang === "es" ? /No tienes que darle permiso a nadie/ : /You do not need to give anyone permission/);
  }
});

test("PLA-334 #4: a long list of files is cut after eight", () => {
  const many = Array.from({ length: 11 }, (_, i) => `src/f${i}.ts`);
  const text = words(PO_ENTREGA, "es").leftFiles(many);
  assert.match(text, /src\/f7\.ts, …\.$/);
  assert.doesNotMatch(text, /src\/f8\.ts/);
});
