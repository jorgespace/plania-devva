// PLA-I46-6: how Plania reaches a project's running app to take stills of it. Stored in Plania
// (projects.settings.capture), never in the app repo. Secrets never: the test user's password is
// not stored anywhere; session.password_command sets a fresh one on the seed's test user for each run.
import { z } from "zod";

// The two widths every page is taken at (the owner, 13 Nov 2026): desktop 1280, phone 390.
export const VIEWPORTS = {
  // PLA-110 (guided test PLA-86, F-28): the bar is 1440×800, the size the owner reads Plania and the apps at.
  desktop: { width: 1440, height: 800, mobile: false, scale: 1 },
  phone: { width: 390, height: 844, mobile: true, scale: 2 },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;
export const VIEWPORT_NAMES = Object.keys(VIEWPORTS) as ViewportName[];
export type ViewportSize = { width: number; height: number; mobile: boolean; scale: number };

// PLA-I105-1: sizes a project adds to the two above (a tablet held sideways, a TV). A builder's look photographs them
// too; the photo pass and the Ventana keep the two built-in ones.
const VIEWPORT_NAME = /^[a-z][a-z0-9-]{0,23}$/;
const extraViewport = z
  .object({
    name: z.string().regex(VIEWPORT_NAME, "lowercase letters, digits and dashes"),
    width: z.number().int().min(240).max(3840),
    height: z.number().int().min(240).max(3840),
    mobile: z.boolean().optional(),
    scale: z.number().min(1).max(3).optional(),
  })
  .strict();

/** Every size a project's screens are looked at: the built-in two, then the project's own. */
export function viewportsOf(s: { viewports?: { name: string; width: number; height: number; mobile?: boolean; scale?: number }[] } | null | undefined): Record<string, ViewportSize> {
  const out: Record<string, ViewportSize> = { ...VIEWPORTS };
  for (const v of s?.viewports ?? []) if (!(v.name in VIEWPORTS)) out[v.name] = { width: v.width, height: v.height, mobile: v.mobile ?? false, scale: v.scale ?? 1 };
  return out;
}

// A test account only: a reserved test domain (RFC 2606 / 6761), so a real person's address never fits.
const TEST_USER = /^[a-z0-9._%+-]+@([a-z0-9-]+\.)*(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid|localhost))$/i;
const PATH = /^\/[^\s]*$/;
// PLA-I48-3: the same rule for code that acts on a stored user (Cómo probarla's password).
export const isTestUser = (user: string): boolean => TEST_USER.test(user);
const PAGE_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;
// PLA-I108-4: the name of a second test account (a role), as a view asks for it: as: "admin".
export const ROLE = /^[a-z][a-z0-9_-]{0,23}$/;
export const ROLE_HINT = "a role named in settings.capture.session.accounts (lowercase letters, digits, - and _)";

// PLA-I74-10: the URL a page must land on. A follow click once landed on another page and the photo was shown as the
// delivery. A path that starts with /, no query; a segment «:name» matches any one segment, a final «*» any rest.
export const LANDING = /^\/[^\s?#]*$/;
export const LANDING_HINT = "a path that starts with / (no query): :name matches one segment, a final * matches the rest";

/** The path a page's photo must be on: its url, else its path (without the query), else, with a follow that is a path,
 * anything under that prefix.
 * PLA-I82-3 (guided test 4): a view with a follow opens a record from a list, so it lands under its path: a follow by
 * CSS selector accepts the path or anything under it (it used to check nothing, and an exact url beside it bounced
 * /x/<id> against /x/), and so does a plain url given with a follow. A url with :name or * keeps its own rule; a view
 * without follow still checks its exact path. */
export function landingOf(pg: { path: string; follow?: string; url?: string }): string | null {
  const under = (p: string) => `${trim(p.split(/[?#]/)[0] || "/").replace(/\/$/, "")}/**`;
  if (pg.url) return pg.follow && !/[*:]/.test(pg.url) ? under(pg.url) : pg.url;
  if (pg.follow) return pg.follow.startsWith("/") ? `${pg.follow.replace(/\*$/, "")}*` : under(pg.path);
  return pg.path.split(/[?#]/)[0] || "/";
}

const trim = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
/** Whether the page the browser is on (a full URL or a path) is the declared one. A final «/**» is the path itself or
 * anything under it (PLA-I82-3). */
export function landsOn(pattern: string, at: string): boolean {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(at, "http://x").pathname);
  } catch {
    return false;
  }
  if (pattern.endsWith("/**")) {
    const base = trim(pattern.slice(0, -3) || "/");
    const got = trim(pathname);
    return base === "/" || got === base || got.startsWith(`${base}/`);
  }
  const star = pattern.endsWith("*");
  const want = trim(star ? pattern.slice(0, -1) : pattern).split("/");
  const got = trim(pathname).split("/");
  if (star) {
    // «/panel/novias/*» is /panel/novias/<anything>; a final «/» before * still needs something after it.
    const open = pattern.endsWith("/*");
    if (got.length < want.length + (open ? 1 : 0)) return false;
    return want.every((seg, i) => (seg.startsWith(":") ? !!got[i] : i === want.length - 1 && !open ? got[i]!.startsWith(seg) : seg === got[i]));
  }
  return got.length === want.length && want.every((seg, i) => (seg.startsWith(":") ? !!got[i] : seg === got[i]));
}

const page = z
  .object({
    // Stable id of the page across runs (the latest read groups by it). Lowercase, digits and dashes.
    key: z.string().regex(PAGE_KEY, "lowercase letters, digits and dashes"),
    path: z.string().regex(PATH, "a path that starts with /").max(300),
    label: z.string().trim().min(1).max(60), // Spanish, shown on the floor
    session: z.boolean().optional(), // behind the login: log in with the test user first
    // PLA-I108-4: behind the login of another test account (session.accounts): the page is opened signed in as it.
    as: z.string().regex(ROLE, ROLE_HINT).optional(),
    // Open path, then go to the href of the first element matching this CSS selector (e.g. the first ficha in a list).
    follow: z.string().min(1).max(200).optional(),
    full_page: z.boolean().optional(), // the whole scroll height instead of the first screen
    // PLA-I74-10: the path the photo must be taken on (landingOf has the default).
    url: z.string().regex(LANDING, LANDING_HINT).max(300).optional(),
  })
  .strict();

const session = z
  .object({
    login_path: z.string().regex(PATH).max(300),
    user: z.string().max(120).regex(TEST_USER, "a test address on a reserved domain (example.com, .test), never a real account"),
    // The login form's input names.
    user_field: z.string().min(1).max(60),
    password_field: z.string().min(1).max(60),
    // Run in the checkout before logging in; {user} is replaced. Plania writes a fresh random password
    // to its stdin twice (new + repeat), so no password is kept in Plania or in the repo.
    password_command: z.string().min(1).max(300),
    // After submitting, the page must reach a path starting with this (default: anything but login_path).
    after_login_prefix: z.string().regex(PATH).max(300).optional(),
    // PLA-I108-4: more test accounts, one per role a screen may need (an admin panel the plain test user cannot open).
    // A view names one with as: "<role>". seed_command runs in the copy before the sign-in and makes sure the account
    // exists there with that role ({user} and {as} are replaced; it must be safe to run twice), so every copy has it.
    // password_command defaults to the session's own, with this account's {user}.
    accounts: z
      .array(
        z
          .object({
            as: z.string().regex(ROLE, "lowercase letters, digits, - and _"),
            user: z.string().max(120).regex(TEST_USER, "a test address on a reserved domain (example.com, .test), never a real account"),
            seed_command: z.string().min(1).max(300).optional(),
            password_command: z.string().min(1).max(300).optional(),
          })
          .strict(),
      )
      .max(6)
      .optional(),
  })
  .strict();

export const captureSettingsSchema = z
  .object({
    // How the test copy starts on the machine (Encenderla, src/captures/prueba.ts). {port} is replaced; the port
    // is the first free one from this one up, so two floors and a runner's dev server never clash.
    start_command: z.string().min(1).max(300),
    port: z.number().int().min(1024).max(65535),
    // PLA-I46-8: run once in the test copy when its dependencies are missing or the lockfile changed.
    // Default: npm ci / pnpm install --frozen-lockfile / yarn install --frozen-lockfile, from the lockfile there.
    install_command: z.string().min(1).max(300).optional(),
    // The path that answers once the app is up (default /).
    ready_path: z.string().regex(PATH).max(300).optional(),
    pages: z.array(page).min(1).max(12),
    session: session.optional(),
    // PLA-I52-1: the repo paths that count as touching the screen (a delivery there needs a muestra).
    // Default: src/captures/muestra.ts DEFAULT_UI_GLOBS. ** spans folders, * stays inside one.
    ui_globs: z.array(z.string().min(1).max(120)).min(1).max(30).optional(),
    // PLA-I105-1: extra sizes for a builder's look (viewportsOf), e.g. {name: "tablet", width: 1180, height: 820}.
    viewports: z.array(extraViewport).max(4).optional(),
    // PLA-75: a delivery whose branch changes the database runs on its own copy of the app's database with the
    // branch's migrations applied (<db>_entrega), never on the app's own database. env_var names the URL in the app's
    // env file; migrate_command runs in the delivery's copy with that variable pointing at the copy.
    database: z
      .object({
        env_var: z.string().regex(/^[A-Z_][A-Z0-9_]*$/).max(60).default("DATABASE_URL"),
        migrate_command: z.string().min(1).max(300),
        // PLA-290: the seed «Revisar proyecto» runs on its empty <db>_revision database, any shell like migrate_command.
        // Unset: the db:seed, seed or prisma:seed script (src/captures/revision.ts seedCommandOf).
        seed_command: z.string().min(1).max(300).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    const names = new Set<string>(VIEWPORT_NAMES);
    (s.viewports ?? []).forEach((v, i) => {
      if (names.has(v.name)) ctx.addIssue({ code: "custom", path: ["viewports", i, "name"], message: "duplicate viewport name (desktop and phone are built in)" });
      names.add(v.name);
    });
    const keys = new Set<string>();
    s.pages.forEach((p, i) => {
      if (keys.has(p.key)) ctx.addIssue({ code: "custom", path: ["pages", i, "key"], message: "duplicate page key" });
      keys.add(p.key);
      if (p.session && !s.session) ctx.addIssue({ code: "custom", path: ["pages", i, "session"], message: "a page behind a session needs settings.capture.session" });
      if (p.as && !(s.session?.accounts ?? []).some((a) => a.as === p.as)) ctx.addIssue({ code: "custom", path: ["pages", i, "as"], message: "no such account in settings.capture.session.accounts" });
    });
    const roles = new Set<string>();
    (s.session?.accounts ?? []).forEach((a, i) => {
      if (roles.has(a.as)) ctx.addIssue({ code: "custom", path: ["session", "accounts", i, "as"], message: "duplicate account" });
      roles.add(a.as);
    });
  });

export type CaptureSettings = z.infer<typeof captureSettingsSchema>;
export type CapturePage = CaptureSettings["pages"][number];

// Returns the parsed settings or a message naming the first bad field.
export function parseCaptureSettings(v: unknown): { ok: true; settings: CaptureSettings } | { ok: false; field: string; hint: string } {
  const r = captureSettingsSchema.safeParse(v);
  if (r.success) return { ok: true, settings: r.data };
  const issue = r.error.issues[0]!;
  return { ok: false, field: ["settings", "capture", ...issue.path].join("."), hint: issue.message };
}

/** PLA-I108-4: the account a view signs in with: the session's own test user, or the one its `as` names. null: the
 * project has no session, or no account by that name. */
export type TestAccount = { as: string | null; user: string; password_command: string; seed_command: string | null };
export function accountOf(s: Pick<CaptureSettings, "session"> | null | undefined, as?: string | null): TestAccount | null {
  const ses = s?.session;
  if (!ses) return null;
  if (!as) return { as: null, user: ses.user, password_command: ses.password_command, seed_command: null };
  const a = (ses.accounts ?? []).find((x) => x.as === as);
  return a ? { as: a.as, user: a.user, password_command: a.password_command ?? ses.password_command, seed_command: a.seed_command ?? null } : null;
}
export const rolesOf = (s: Pick<CaptureSettings, "session"> | null | undefined): string[] => (s?.session?.accounts ?? []).map((a) => a.as);

export function baseUrl(s: Pick<CaptureSettings, "port">): string {
  return `http://localhost:${s.port}`;
}
