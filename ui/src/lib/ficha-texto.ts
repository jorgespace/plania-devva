// PLA-I106-2: two readings of a text an agent wrote, for the ficha. Pure, tested without a browser
// (test/i106-2-texto.test.ts).
//   stepsOf    «Para probarlo» as steps: several sentences, lines or a written numbering become a numbered list;
//              one sentence stays one paragraph.
//   linkParts  a raw address inside a text becomes a named link («PR #345 ↗», «example.test ↗»); the address itself
//              is never shown.
// No "@/" imports: tests read lib files with node directly.

// A word that ends in a period without ending the sentence. One letter alone («p. ej.», «a. m.», an initial) never
// ends one either.
// Compared without accents (lastWord strips them).
const ABBR = new Set(["ej", "etc", "aprox", "num", "pag", "vs", "sr", "sra", "srta", "dr", "dra", "ud", "uds", "art", "fig", "cap", "tel", "e.g", "i.e", "a.m", "p.m"]);
const MARK = /^\s*(?:\d{1,2}[.)]|[-–•*])\s+/;
const OPENS = /[A-ZÁÉÍÓÚÜÑ¿¡\u00ab"\u201c(]/;

/** The last word before a sentence's period, lower case, without the period. */
function lastWord(s: string): string {
  const m = /([^\s(\u00ab"\u201c]+)[.!?…]+["\u00bb\u201d)]?$/.exec(s);
  return (m?.[1] ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** One paragraph cut at its sentence ends: a period, a question or exclamation mark or an ellipsis, then a space,
 *  then a capital (or an opening mark). An address, a decimal and an abbreviation hold no such cut. */
function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  const end = /[.!?…]+["\u00bb\u201d)]?\s+/g;
  for (let m = end.exec(text); m; m = end.exec(text)) {
    const cut = m.index + m[0].length;
    const next = text[cut] ?? "";
    if (!OPENS.test(next)) continue;
    const head = text.slice(from, m.index + m[0].trimEnd().length);
    if (m[0].trimStart().startsWith(".")) {
      const word = lastWord(head);
      if (/^\p{L}$/u.test(word) || ABBR.has(word)) continue;
    }
    out.push(head.trim());
    from = cut;
  }
  out.push(text.slice(from).trim());
  return out.filter(Boolean);
}

/** A numbering written in one line («1. Abre 2. Mira 3. Cierra»): its items, or null when the line holds none. The
 *  numbers must start the line at 1 and follow each other, so «vuelta 2. Luego» is not one. */
function inlineNumbered(line: string): string[] | null {
  const marks = [...line.matchAll(/(^|\s)(\d{1,2})[.)]\s+(?=\S)/g)];
  const seq: { at: number; len: number }[] = [];
  for (const m of marks) {
    if (Number(m[2]) !== seq.length + 1) continue;
    const at = m.index + m[1]!.length;
    if (seq.length === 0 && at !== 0) return null;
    seq.push({ at, len: m[0].length - m[1]!.length });
  }
  if (seq.length < 2) return null;
  return seq.map((s, i) => line.slice(s.at + s.len, seq[i + 1]?.at ?? line.length).trim()).filter(Boolean);
}

/** A way to try something, as the steps it holds. The writer's own structure wins: several lines are one step each
 *  (their «1.», «2)» or «-» taken off), a numbering inside one line is cut at its numbers; only a plain paragraph is
 *  cut at its sentences. One step comes back as one: the caller draws a paragraph, not a list of one. */
export function stepsOf(text: string | null | undefined): string[] {
  const lines = (text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  if (lines.length > 1) return lines.map((l) => l.replace(MARK, "").trim()).filter(Boolean);
  const line = lines[0]!;
  const numbered = inlineNumbered(line);
  if (numbered) return numbered;
  const one = line.replace(MARK, "").trim();
  return one ? sentences(one) : [];
}

// ---- named links

export type TextPart = { text: string; href?: undefined } | { text: string; href: string; pr: number | null };

const URL_RE = /https?:\/\/[^\s<>\u0022\u0027\u00ab\u00bb\u201c\u201d]+/g;
/** What closes a sentence or a bracket around an address is not part of it: «(https://x.test/pr/3), pero». A closing
 *  bracket stays when the address opened one. */
function trimUrl(raw: string): string {
  let u = raw;
  for (;;) {
    const last = u[u.length - 1] ?? "";
    if (/[.,;:!?…]/.test(last)) u = u.slice(0, -1);
    else if (last === ")" && !balanced(u, "(", ")")) u = u.slice(0, -1);
    else if (last === "]" && !balanced(u, "[", "]")) u = u.slice(0, -1);
    else return u;
  }
}
const balanced = (s: string, open: string, close: string) => s.split(open).length === s.split(close).length;

/** The number of the pull request an address points at (…/pull/345, …/pr/345, …/pulls/345), or null. */
export function prNumberOf(url: string): number | null {
  try {
    const m = /\/(?:pull|pulls|pr)\/(\d+)(?:\/|$)/.exec(new URL(url).pathname);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** A link's name: «PR #345 ↗» for a pull request, else the site («example.test ↗»). */
export function linkName(url: string): string {
  const pr = prNumberOf(url);
  if (pr !== null) return `PR #${pr} ↗`;
  try {
    return `${new URL(url).hostname.replace(/^www\./, "")} ↗`;
  } catch {
    return "↗";
  }
}

/** A text as plain runs and named links, in order. Only http and https addresses become links; anything that does not
 *  parse as an address stays text. */
export function linkParts(text: string | null | undefined): TextPart[] {
  const s = text ?? "";
  const out: TextPart[] = [];
  let from = 0;
  for (const m of s.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    let ok = false;
    try {
      ok = /^https?:$/.test(new URL(url).protocol) && !!new URL(url).hostname;
    } catch {
      ok = false;
    }
    if (!ok) continue;
    if (m.index > from) out.push({ text: s.slice(from, m.index) });
    out.push({ text: linkName(url), href: url, pr: prNumberOf(url) });
    from = m.index + url.length;
  }
  if (from < s.length) out.push({ text: s.slice(from) });
  return out;
}
