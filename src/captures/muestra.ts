// PLA-I52-1: la muestra. What Taller hands over with a delivery so Plania can show it to the owner (El Probador,
// PLA-IDEA18): one sentence for the owner, the views the change touched (path and state) and three steps to try it.
// A delivery whose diff touches the screen, on a project Plania can photograph (settings.capture), cannot finish
// without one: MUESTRA_REQUIRED. Nobody is asked to approve what they cannot see.
import { z } from "zod";
import type { GitFn } from "../runner/worktree.js";
import { LANDING, LANDING_HINT, ROLE, ROLE_HINT } from "./settings.js";

const PATH = /^\/[^\s]*$/;
// PLA-I97-5: the limits the schema enforces, in one place, so finish's description states the same numbers.
export const MUESTRA_LIM = { frase: 160, label: 60, path: 300, estado: 80, follow: 200, scroll: 200, click: 80, fill: 200, path_command: 300, vistas: 6, acciones: 6, pasos: 3, paso: 140, datos: 20_000 } as const;
const KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;

// One thing to do on the page before the still, so a state (a form open, a row switched off) can be shown.
const accion = z.union([
  z.object({ click: z.string().trim().min(1).max(MUESTRA_LIM.click) }).strict(), // the visible text of what to click
  z.object({ fill: z.string().min(1).max(MUESTRA_LIM.fill), value: z.string().max(MUESTRA_LIM.fill) }).strict(), // a CSS selector and its value
]);

const vista = z
  .object({
    key: z.string().regex(KEY, "lowercase letters, digits and dashes"),
    label: z.string().trim().min(1).max(MUESTRA_LIM.label), // Spanish, shown on the card
    path: z.string().regex(PATH, "a path that starts with /").max(MUESTRA_LIM.path),
    estado: z.string().trim().min(1).max(MUESTRA_LIM.estado).optional(), // the state shown, in words: «con una sucursal apagada»
    session: z.boolean().optional(), // behind the test user's login
    // PLA-I108-4: behind the login of another test account of the project (settings.capture.session.accounts), by its
    // role: as: "admin". The photo is taken signed in as that account.
    as: z.string().regex(ROLE, ROLE_HINT).optional(),
    follow: z.string().min(1).max(MUESTRA_LIM.follow).optional(), // as in settings.capture.pages: go to the first matching href
    acciones: z.array(accion).max(MUESTRA_LIM.acciones).optional(),
    // PLA-I82-4 (guided test 4): a CSS selector of the part the change is in, scrolled into view before the photo. The
    // photo is the whole page anyway; a #anchor in path works the same way (it is not navigated to, it is scrolled to).
    scroll: z.string().min(1).max(MUESTRA_LIM.scroll).optional(),
    // PLA-I74-10: the path the photo must be on (default: path; with a follow, anything under it: PLA-I82-3). A photo taken
    // on another URL is marked wrong and holds «Aceptar» back.
    url: z.string().regex(LANDING, LANDING_HINT).max(MUESTRA_LIM.path).optional(),
    // PLA-I92-3 (guided test 7): a view whose path needs a value the copy cannot be told in advance (a signed share
    // link, a token the app computes from a secret). A shell command run in the copy's checkout, with the app's env
    // file and the copy's own database, that prints the path to open on its last line of output. path stays the plain
    // prefix the owner reads; the photo opens what the command printed.
    path_command: z.string().trim().min(1).max(MUESTRA_LIM.path_command).optional(),
  })
  .strict();

export const muestraSchema = z
  .object({
    frase: z.string().trim().min(1).max(MUESTRA_LIM.frase), // what changes for the people who use the app, in one sentence
    vistas: z.array(vista).min(1).max(MUESTRA_LIM.vistas),
    pasos: z.array(z.string().trim().min(1).max(MUESTRA_LIM.paso)).length(MUESTRA_LIM.pasos), // three ways to try it, in plain words
    // PLA-78: the fake rows the views need (an appointment today, a client with a stage…), as SQL. Plania loads them
    // into both throwaway copies' databases (<db>_entrega and <db>_prueba, never the app's own) in one transaction
    // before the pictures, so the card shows the feature with data instead of its empty state. Times relative to
    // now() keep «today» true whenever the pictures are taken.
    datos: z.string().trim().min(1).max(MUESTRA_LIM.datos).optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const keys = new Set<string>();
    m.vistas.forEach((v, i) => {
      if (keys.has(v.key)) ctx.addIssue({ code: "custom", path: ["vistas", i, "key"], message: "duplicate view key" });
      keys.add(v.key);
    });
  });

export type Muestra = z.infer<typeof muestraSchema>;

// What counts as touching the screen when settings.capture.ui_globs does not say. Tests never count.
export const DEFAULT_UI_GLOBS = ["src/app/**", "src/components/**", "src/pages/**", "app/**", "components/**", "pages/**", "ui/src/**", "**/*.css", "**/*.tsx", "**/*.jsx", "**/*.vue", "**/*.svelte"];
const NOT_UI = [/(^|\/)(test|tests|__tests__|e2e)\//, /\.(test|spec)\.[cm]?[jt]sx?$/, /\.stories\.[jt]sx?$/];

// ** spans folders, * stays inside one segment.
export function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

// PLA-I111-4: files that run only on the server, whatever their extension: an API route (app/api/…, pages/api/…, a
// Next route handler route.ts), a *.server.* module, anything under a server/ folder, the middleware. They never draw
// a screen, so they are not se_ve; a mail or export among them is still a behaviour.
export const SERVER_ONLY = [/(^|\/)api\//, /(^|\/)route\.[cm]?[jt]sx?$/, /\.server\.[cm]?[jt]sx?$/, /(^|\/)server\//, /(^|\/)middleware\.[cm]?[jt]s$/];
export const serverOnly = (f: string): boolean => SERVER_ONLY.some((n) => n.test(f));

export function uiFiles(files: string[], globs: readonly string[] = DEFAULT_UI_GLOBS): string[] {
  const res = globs.map(globToRegex);
  return files.filter((f) => !NOT_UI.some((n) => n.test(f)) && !serverOnly(f) && res.some((r) => r.test(f)));
}

// The files a branch changes against its base, read from the project's repo on this machine. It fetches both first
// (best effort) and reads origin's refs, falling back to local ones. null when it cannot tell.
export async function changedFiles(git: GitFn, repo: string, base: string, branch: string): Promise<string[] | null> {
  await git(["fetch", "--quiet", "origin", base, branch], repo).catch(() => null);
  for (const [b, h] of [
    [`origin/${base}`, `origin/${branch}`],
    [base, branch],
    [`origin/${base}`, branch],
  ] as const) {
    const r = await git(["diff", "--name-only", `${b}...${h}`], repo).catch(() => null);
    if (r && r.code === 0) return r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
  }
  return null;
}

// PLA-I52-7: the kind of change, from the files it touches. se_ve: the screen; se_comporta: what the app does with
// no screen of its own (mail, exports, jobs); no_se_ve: everything else (data, refactors, dependencies).
export type Cambio = "se_ve" | "se_comporta" | "no_se_ve";
const BEHAVIOR = /(^|[/._-])(mail|mailer|email|correo|aviso|notif|export|exportar|excel|xlsx|csv|pdf|webhook|cron|job|jobs|sms|whatsapp)([/._-]|s?\.|$)/i;
export function cambioOf(files: string[], globs: readonly string[] = DEFAULT_UI_GLOBS): Cambio {
  if (uiFiles(files, globs).length) return "se_ve";
  return behaviourOf(files);
}
/** PLA-I111-4: the kind of a change that draws no screen: a behaviour (mail, export, job…) or nothing to see. */
export function behaviourOf(files: string[]): Exclude<Cambio, "se_ve"> {
  return files.some((f) => !NOT_UI.some((n) => n.test(f)) && BEHAVIOR.test(f)) ? "se_comporta" : "no_se_ve";
}

// PLA-I97-5: follow is the href prefix of the link to open (it starts with /) or a plain CSS selector. A full URL
// (http://localhost:3000/panel/novias/) or a path without its leading / (panel/novias/) means that path: it is
// rewritten here, at finish, instead of failing at the photo minutes later as "not a valid selector".
export function followPath(follow: string): string {
  const f = follow.trim();
  const url = /^https?:\/\/[^/\s]+(\/\S*)?$/i.exec(f);
  if (url) return url[1] || "/";
  if (/^[A-Za-z0-9_-]+\/[A-Za-z0-9_\-./]*$/.test(f)) return `/${f}`;
  return follow;
}
function withFollowPath(v: unknown): unknown {
  if (!v || typeof v !== "object") return v;
  const f = (v as { follow?: unknown }).follow;
  return typeof f === "string" && followPath(f) !== f ? { ...v, follow: followPath(f) } : v;
}

// PLA-I97-2: shapes runs sent that mean one thing: the muestra as a JSON string, and a view without a key (it gets one
// from its label, or vista-N). Anything else goes to the schema as sent.
export function normalizeMuestra(v: unknown): unknown {
  let m = v;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return v;
    }
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) return m;
  const vistas = (m as { vistas?: unknown }).vistas;
  if (!Array.isArray(vistas)) return m;
  const used = new Set(vistas.map((x) => (x && typeof x === "object" ? (x as { key?: unknown }).key : undefined)).filter((k): k is string => typeof k === "string"));
  const keyed = vistas.map((x0, i) => {
    const x = withFollowPath(x0);
    if (!x || typeof x !== "object" || (x as { key?: unknown }).key !== undefined) return x;
    const label = (x as { label?: unknown }).label;
    const base = (typeof label === "string" ? label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) : "") || `vista-${i + 1}`;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    return { key, ...x };
  });
  return { ...m, vistas: keyed };
}

export function parseMuestra(v: unknown): { ok: true; muestra: Muestra } | { ok: false; field: string; hint: string } {
  const r = muestraSchema.safeParse(normalizeMuestra(v));
  if (r.success) return { ok: true, muestra: r.data };
  const issue = r.error.issues[0]!;
  return { ok: false, field: ["muestra", ...issue.path].join("."), hint: issue.message };
}

// PLA-158 (F-28): a selector the browser cannot read (Playwright's a:has-text("Ana")) was only found when the views
// were photographed, 21 minutes later. Node has no DOM to parse CSS, so this is a conservative check: it refuses the
// Playwright and jQuery forms document.querySelector never accepts, and brackets or quotes left open. A path (follow
// "/panel/x/") and a click by visible text stay allowed; in text mode a quote counts only inside [ ].
const NOT_CSS: [RegExp, string][] = [
  [/:has-text\(/i, ":has-text( is Playwright's, not CSS"],
  [/:text(-is|-matches)?\(/i, ":text( is Playwright's, not CSS"],
  [/:contains\(/i, ":contains( is jQuery's, not CSS"],
  [/:visible\b/i, ":visible is Playwright's or jQuery's, not CSS"],
  [/:nth-match\(/i, ":nth-match( is Playwright's, not CSS"],
  [/>>/, ">> chains Playwright locators, not CSS"],
  [/^\s*(text|xpath|css|id|data-testid|role)=/i, "a Playwright engine prefix (text=, xpath=…) is not CSS"],
];

export function selectorProblem(value: string, mode: "selector" | "text"): string | null {
  for (const [re, why] of NOT_CSS) if (re.test(value)) return why;
  const stack: string[] = [];
  let quote: string | null = null;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "\\") i++;
    else if ((c === '"' || c === "'") && (mode === "selector" || stack.at(-1) === "[")) quote = c;
    else if (c === "[" || c === "(") stack.push(c);
    else if (c === "]" || c === ")") {
      if (stack.pop() !== (c === "]" ? "[" : "(")) return `an unmatched ${c}`;
    }
  }
  if (quote) return `a quote ${quote} left open`;
  if (stack.length) return `a ${stack.at(-1)} left open`;
  return null;
}

/** The first follow, click or fill in the muestra that document.querySelector could not read, with why. */
export function muestraSelectorIssue(m: Muestra): { field: string; value: string; hint: string } | null {
  for (const [i, v] of m.vistas.entries()) {
    if (v.follow && !v.follow.startsWith("/")) {
      const why = selectorProblem(v.follow, "selector");
      if (why) return { field: `muestra.vistas.${i}.follow`, value: v.follow, hint: `${why}: follow takes a path that starts with / (the link's href prefix) or a plain CSS selector` };
    }
    if (v.scroll) {
      const why = selectorProblem(v.scroll, "selector");
      if (why) return { field: `muestra.vistas.${i}.scroll`, value: v.scroll, hint: `${why}: scroll takes a plain CSS selector` };
    }
    for (const [j, a] of (v.acciones ?? []).entries()) {
      const [what, value, mode] = "click" in a ? (["click", a.click, "text"] as const) : (["fill", a.fill, "selector"] as const);
      const why = selectorProblem(value, mode);
      if (why) return { field: `muestra.vistas.${i}.acciones.${j}.${what}`, value, hint: `${why}: ${what === "click" ? "click takes the visible text of what to click or a plain CSS selector" : "fill takes a plain CSS selector"}` };
    }
  }
  return null;
}

export const MUESTRA_HINT =
  "this delivery changes the screen: pass muestra {frase (one sentence for the owner), vistas [{key, label, path, estado?, session?, acciones?}] (the views it touched), pasos [three ways to try it], datos? (SQL with the fake rows the views need)} so Plania can photograph it before asking the owner";

// PLA-I92-3 (guided test 7): a path written as a pattern (/compartir/titulo/<enlace>, /titulos/[id], /x/:id, /x/{id})
// is opened as written and lands on the app's «not found» page. Refused at finish, whatever else the muestra says.
const PLACEHOLDER: [RegExp, string][] = [
  [/<[^>]*>|%3C[^/]*%3E/i, "<…>"],
  [/\{[^}]*\}|%7B[^/]*%7D/i, "{…}"],
  [/\/\[[^\]/]*\](?=\/|$|\?|#)/, "[…]"],
  [/\/:[A-Za-z_][A-Za-z0-9_]*(?=\/|$|\?|#)/, ":name"],
];

/** The first view whose path is a pattern rather than a real path, with a hint; null when every path is real. */
export function muestraPlaceholderIssue(m: Muestra): { field: string; value: string; hint: string } | null {
  for (const [i, v] of m.vistas.entries()) {
    const hit = PLACEHOLDER.find(([re]) => re.test(v.path));
    if (hit)
      return {
        field: `muestra.vistas.${i}.path`,
        value: v.path,
        hint: `the path holds a placeholder (${hit[1]}) and is opened exactly as written, so the photo is the app's "not found" page. Put a real value there: seed the record in datos with an id or token derived from the ticket key and use it in path, or, for a value the copy has to compute (a signed link, a token), give path_command, a command run in the delivery copy that prints the path, and keep path as the fixed part (e.g. /share/title/)`,
      };
  }
  return null;
}

export const MUESTRA_NOT_FOUND_HINT =
  "this view answers 404 (or shows the app's 'not found' page) on the running delivery copy: the path does not exist in this branch. Check the route's real segments in the code (e.g. /titulos/tmdb/pelicula/603, not /movie/603), or give path_command when the path needs a value only the copy can make";
