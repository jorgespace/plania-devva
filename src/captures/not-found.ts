// PLA-I92-3 (guided test 7): both deliveries of a real run reached the owner with «después» photos of the app's
// «Página no encontrada»: one view's path held a placeholder, the other named a route that does not exist. A Next.js
// app answers 200 with its not-found page when notFound() runs after streaming began, so the HTTP status alone does
// not tell. These read the page's own words: its title, its first headings and Next's default 404 markup. The body is
// never read: a page may well say «no encontramos citas» about its own data. PLA-I92-3 (review): only the 404 status,
// Next's marker and the title decide; a view that shows a state on purpose (estado, an empty-state still) is never
// read this way (ViewPage.empty_ok).
// PLA-383: Next's marker is also <meta name="next-error" content="not-found">, which it adds when notFound() ran. An
// app's /admin answered 200, kept its own title and showed a 404 with no heading: only the marker told.

/** What the browser reads off a page for this (title, the first h1/h2 texts, Next's 404 heading or marker). */
export type PageHeads = { title?: string | null; heads?: string | null; next404?: boolean | null };

const NOT_FOUND = [
  /\bno (se )?(ha )?encontr(ad[ao]s?|[oó])(?![a-záéíóúñ])/i, // «Página no encontrada», «No se encontró la película»
  /(?<![a-záéíóúñ])(p[aá]gina|ruta|recurso) no existe(?![a-záéíóúñ])/i,
  /\bnot found\b/i,
  /\bcould not be found\b/i,
  /\bpage (does not|doesn't) exist\b/i,
  /^\s*(error\s*)?404\b/i, // «404», «Error 404», «404: This page could not be found.»
];

/** The not-found line a page shows (its title or heading, short), or null when it looks like a real page. */
export function notFoundOf(t: PageHeads | null | undefined, opts: { heading?: boolean } = {}): string | null {
  if (!t) return null;
  const line = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 120);
  if (t.next404) return "404";
  // PLA-I114-5: a map photo (heading: true) also reads the page's first heading, when short. An app's /admin, opened
  // by an account without the role, answered «Página no encontrada» under its usual title and became the photo.
  if (opts.heading) {
    const first = (t.heads ?? "").split("\n").map((x) => x.trim()).find(Boolean) ?? "";
    if (first && first.length <= 60 && NOT_FOUND.some((re) => re.test(first))) return line(first);
  }
  // PLA-I92-3 (review): the title decides. A heading alone is often a real empty state («No se encontraron
  // películas»), so it only counts (as the clearer line) when the title says not-found too.
  const notFound = (s: string) => NOT_FOUND.some((re) => re.test(s));
  const title = (t.title ?? "").trim();
  if (!title || !notFound(title)) return null;
  const head = (t.heads ?? "").split("\n").map((x) => x.trim()).find((x) => x && notFound(x));
  return line(head ?? title);
}

const strip = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** The same reading on raw HTML (finish asks the delivery copy with fetch, no browser): <title>, the first h1/h2,
 * and Next's default 404 heading (class next-error-h1). */
export function notFoundInHtml(html: string): string | null {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const heads = [...html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)].slice(0, 4).map((m) => strip(m[1] ?? ""));
  const next404 = /class="[^"]*\bnext-error-h1\b[^"]*"[^>]*>\s*404\s*</i.test(html);
  return notFoundOf({ title: strip(title), heads: heads.join("\n"), next404 });
}

/** The browser-side reader: { title, heads, next404 } of the page as it is now. */
export const PAGE_HEADS_SCRIPT = `(() => { /* __planiaHeads */
  const heads = [...document.querySelectorAll('h1, h2')].slice(0, 4).map((e) => (e.innerText || e.textContent || '').trim()).join('\\n');
  const n = document.querySelector('.next-error-h1');
  const m = document.querySelector('meta[name="next-error"][content="not-found"]');
  return { title: document.title || '', heads, next404: !!m || (!!n && /404/.test(n.textContent || '')) };
})()`;
