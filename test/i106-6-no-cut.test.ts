// PLA-I106-6: a guard that fails when cut text comes back to the ficha. Repo tests never open a browser, so this
// reads every ui/src/ficha-*.css and refuses, rule by rule:
//   - a line clamp or an ellipsis (text the owner or an agent wrote is never cut);
//   - an inner scroll box (overflow auto or scroll): the page is the one thing that scrolls;
//   - a silent cut: one rule that both forbids wrapping and hides what overflows;
//   - a font size that is not one of the six tokens (and so nothing under 11px);
//   - a radius that is not a token (999px, 50% and hairlines of 3px or less aside).
// What is allowed on purpose is listed below, each with its reason; the list may only shrink: an entry that no longer
// matches a rule fails the test too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const DIR = path.resolve(import.meta.dirname, "../ui/src");
const FILES = readdirSync(DIR)
  // gasto.css: the spend card and row live inside the frame too.
  .filter((f) => /^ficha-.*\.css$/.test(f) || f === "gasto.css")
  .sort();

export type Decl = { file: string; selector: string; prop: string; value: string };
type Rule = { file: string; selector: string; decls: Decl[] };

/** A stylesheet as its rules, media queries opened up (their rules count as any other). */
export function rulesOf(file: string, css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const walk = (from: number, to: number) => {
    let i = from;
    while (i < to) {
      const open = src.indexOf("{", i);
      if (open < 0 || open >= to) return;
      let depth = 1;
      let j = open + 1;
      for (; j < to && depth > 0; j++) depth += src[j] === "{" ? 1 : src[j] === "}" ? -1 : 0;
      const selector = src.slice(i, open).trim().replace(/\s+/g, " ");
      const body = src.slice(open + 1, j - 1);
      if (selector.startsWith("@media") || selector.startsWith("@supports")) walk(open + 1, j - 1);
      else if (!selector.startsWith("@")) {
        const decls = body
          .split(";")
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => ({ file, selector, prop: d.slice(0, d.indexOf(":")).trim(), value: d.slice(d.indexOf(":") + 1).trim() }));
        out.push({ file, selector, decls });
      }
      i = j;
    }
  };
  walk(0, src.length);
  return out;
}

type Allowed = { selector: string; prop: string; why: string };
// Each entry: the rule's selector exactly as written, the property, and why it may stay.
const ALLOW: Allowed[] = [
  { selector: ".fi-main", prop: "overflow-y", why: "the page: the one scroller of the frame" },
  { selector: ".fi-rail", prop: "overflow-y", why: "the rail scrolls as one, beside the page (and as the folded list on a phone)" },
];

const TYPE = ["--fi-t-title", "--fi-t-lead", "--fi-t-read", "--fi-t-ui", "--fi-t-note", "--fi-t-cap"];
// PLA-I117 (canvas «La idea en una hoja»): an idea's Resumen is its own page with four larger sizes and its cards' radii,
// declared once in ficha-hoja.css (checked below); nothing else may use them to leave the scale.
const HOJA_TYPE = ["--fh-t-display", "--fh-t-h1", "--fh-t-h2", "--fh-t-body"];
const px = (v: string) => [...v.matchAll(/(-?\d*\.?\d+)px/g)].map((m) => Number(m[1]));

/** Why a declaration is refused, or null. */
export function refusal(d: Decl, rule: Decl[]): string | null {
  const v = d.value.replace(/\s*!important$/, "").trim();
  if (d.prop === "-webkit-line-clamp" || d.prop === "line-clamp") return /^(none|unset|initial)$/.test(v) ? null : "a line clamp cuts text";
  if (d.prop === "text-overflow") return /ellipsis/.test(v) ? "an ellipsis cuts text" : null;
  if (/^overflow(-[xy])?$/.test(d.prop)) return /\b(auto|scroll)\b/.test(v) ? "an inner scroll box" : null;
  if (d.prop === "white-space" && /^nowrap$/.test(v)) {
    const hides = rule.some((x) => /^overflow(-x)?$/.test(x.prop) && /^(hidden|clip)/.test(x.value));
    return hides ? "one line that hides what does not fit" : null;
  }
  if (d.prop === "font-size") {
    if (/^(inherit|unset|initial)$/.test(v)) return null;
    const m = /^var\((--f[ih]-t-[a-z0-9]+)\)$/.exec(v);
    return m && (TYPE.includes(m[1]!) || (HOJA_TYPE.includes(m[1]!) && d.file === "ficha-hoja.css")) ? null : "a font size that is not one of the six tokens";
  }
  if (d.prop === "font") return /^inherit$/.test(v) ? null : "a font shorthand sets a size outside the tokens";
  if (/^border(-[a-z]+)*-radius$/.test(d.prop)) {
    if (/^(0|inherit|50%|999px)$/.test(v) || /^var\(--fi-r(-[a-z]+)?\)$/.test(v)) return null;
    if (d.file === "ficha-hoja.css" && /^var\(--fh-r-[a-z]+\)$/.test(v)) return null;
    const n = px(v);
    return n.length > 0 && n.every((x) => x <= 3) && !/[^\d.px\s]/.test(v) ? null : "a radius that is not a token";
  }
  return null;
}

const RULES = FILES.flatMap((f) => rulesOf(f, readFileSync(path.join(DIR, f), "utf8")));
const allowed = (d: Decl) => ALLOW.some((a) => a.selector === d.selector && a.prop === d.prop);

test("I106-6: the guard reads every ficha stylesheet", () => {
  assert.ok(FILES.length >= 10, `ficha stylesheets found: ${FILES.join(", ")}`);
  assert.ok(FILES.includes("ficha-iniciativa.css") && FILES.includes("ficha-paso.css") && FILES.includes("ficha-resumen.css"));
  assert.ok(RULES.length > 500, "the rules were parsed");
});

test("I106-6: no ficha rule cuts text, scrolls inside the page or leaves the frame's scale", () => {
  const bad: string[] = [];
  for (const r of RULES) for (const d of r.decls) {
    const why = refusal(d, r.decls);
    if (why && !allowed(d)) bad.push(`${d.file}  ${d.selector}  { ${d.prop}: ${d.value} }  ${why}`);
  }
  assert.deepEqual(bad, [], "fix the rule (the page grows, the text wraps); allow only chrome, with its reason");
});

test("I106-6: the allow-list only holds what still exists, so it can only shrink", () => {
  for (const a of ALLOW) {
    assert.ok(a.why.length > 10, `${a.selector} ${a.prop} says why`);
    const hit = RULES.some((r) => r.selector === a.selector && r.decls.some((d) => d.prop === a.prop && refusal(d, r.decls)));
    assert.ok(hit, `${a.selector} { ${a.prop} } is allowed but no rule needs it any more: take it off the list`);
  }
  assert.equal(new Set(ALLOW.map((a) => `${a.selector}|${a.prop}`)).size, ALLOW.length, "no entry twice");
});

test("I106-6: the guard refuses each kind of cut (and lets the frame's own values through)", () => {
  const one = (css: string) => {
    const r = rulesOf("x.css", css)[0]!;
    return r.decls.map((d) => refusal(d, r.decls)).filter(Boolean);
  };
  assert.equal(one(".a { display: -webkit-box; -webkit-line-clamp: 2; }").length, 1);
  assert.equal(one(".a { -webkit-line-clamp: unset; }").length, 0);
  assert.equal(one(".a { text-overflow: ellipsis; }").length, 1);
  assert.equal(one(".a { overflow: auto; }").length, 1);
  assert.equal(one(".a { overflow-y: scroll; }").length, 1);
  assert.equal(one(".a { overflow: hidden; }").length, 0);
  assert.equal(one(".a { white-space: nowrap; overflow: hidden; }").length, 1);
  assert.equal(one(".a { white-space: nowrap; }").length, 0);
  assert.equal(one(".a { font-size: 12px; }").length, 1);
  assert.equal(one(".a { font-size: 10.5px; }").length, 1);
  assert.equal(one(".a { font-size: var(--fi-t-note); }").length, 0);
  assert.equal(one(".a { font-size: var(--fi-t-cap) !important; }").length, 0);
  assert.equal(one(".a { font-size: var(--other); }").length, 1);
  assert.equal(one(".a { font: 500 12px/1.4 sans-serif; }").length, 1);
  assert.equal(one(".a { border-radius: 12px; }").length, 1);
  assert.equal(one(".a { border-radius: 999px; }").length, 0);
  assert.equal(one(".a { border-radius: 50%; }").length, 0);
  assert.equal(one(".a { border-radius: 2px; }").length, 0);
  assert.equal(one(".a { border-radius: var(--fi-r-s); }").length, 0);
  // a media query's rules are read like any other
  assert.equal(rulesOf("x.css", "@media (max-width: 639px) {\n  .a { overflow-y: auto; }\n  .b { color: red; }\n}\n.c { top: 0; }").length, 3);
});

test("I106-6: the frame's scale is declared once: six type sizes, none under 11px", () => {
  const css = readFileSync(path.join(DIR, "ficha-iniciativa.css"), "utf8");
  const root = /:root \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  const sizes = TYPE.map((t) => Number(new RegExp(`${t}: (\\d+)px`).exec(root)?.[1] ?? NaN));
  assert.deepEqual(sizes, [20, 16, 14, 13, 12, 11]);
  assert.equal([...root.matchAll(/--fi-t-[a-z]+:/g)].length, 6, "six sizes, no seventh");
  for (const t of ["--fi-r: 12px", "--fi-r-s: 8px", "--fi-r-xs: 6px", "--fi-h: 32px", "--fi-h-lg: 40px"]) assert.ok(root.includes(t), t);
  // Nothing else in a ficha stylesheet redefines a type token.
  for (const r of RULES) for (const d of r.decls) if (d.prop.startsWith("--fi-t-")) assert.equal(r.selector, ":root", `${d.file} ${r.selector} redefines ${d.prop}`);
});

test("PLA-I117: the idea page's own scale is declared once, in ficha-hoja.css, and none of it is under 11px", () => {
  const css = readFileSync(path.join(DIR, "ficha-hoja.css"), "utf8");
  const root = /\.fh, \.fh-pop \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  for (const t of HOJA_TYPE) {
    const n = Number(new RegExp(`${t}: (\\d+)px`).exec(root)?.[1] ?? NaN);
    assert.ok(n >= 11, `${t}: ${n}px`);
  }
  assert.equal([...css.matchAll(/--fh-t-[a-z0-9]+:/g)].length, HOJA_TYPE.length, "declared once, no fifth size");
  for (const r of RULES) for (const d of r.decls) if (d.prop.startsWith("--fh-")) assert.equal(`${d.file} ${r.selector}`, "ficha-hoja.css .fh, .fh-pop", `${d.file} ${r.selector} redefines ${d.prop}`);
});

test("I106-6: the layout follows the window's width only, and the phone cut is one number", () => {
  for (const f of FILES) {
    const css = readFileSync(path.join(DIR, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/@media[^{]+/g)) {
      const q = m[0].trim();
      assert.doesNotMatch(q, /height/, `${f}: «${q}» changes the layout with the window's height`);
      // The phone starts under 640px everywhere (max-width: 639px; JS reads `< 640`), never one pixel off.
      assert.doesNotMatch(q, /max-width: 640px|min-width: 639px|min-width: 641px/, `${f}: «${q}» is one pixel off the phone cut (639)`);
    }
  }
  const ficha = readFileSync(path.resolve(DIR, "components/corriente/ficha.tsx"), "utf8");
  const compact = /function useCompact\(\) \{[\s\S]*?\n\}/.exec(ficha)?.[0] ?? "";
  assert.match(compact, /window\.innerWidth < 1400/);
  assert.doesNotMatch(compact, /innerHeight/, "a short window is not a narrow one");
});
