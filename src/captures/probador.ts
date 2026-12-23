// El Probador's read of one delivery (GET /api/projects/:slug/probador/:key): its muestra, the builder's own photos
// of the change (its looks, side «mira»), the live copy, the owner's questions, and whether the step touches the
// screen; and the release card's reel.
// PLA-I109-4: the before-and-after pass that used to run after finish (two copies, pairs, boxes, retakes) is gone:
// the builder's photos, required by finish (src/captures/once.ts requireChangePhotos), are the photos.
import { existsSync } from "node:fs";
import type { Db } from "../db/client.js";
import type { CaptureStill, Project, Task } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { changedFiles, DEFAULT_UI_GLOBS, uiFiles, type Muestra } from "./muestra.js";
import { entregaRead } from "./prueba.js";
import { imageUrl, newestFirst } from "./store.js";
import { preguntasOf, type QA } from "./preguntas.js";
import { branchEndOf, oneBranchOf, ownCommitOf, stepRangeOf } from "../runner/one-branch.js";
import { defaultGit, repoPathOf, type GitFn } from "../runner/worktree.js";
import { readerOf } from "../store/port.js";
import { ne } from "../store/types.js";

export type ProbadorState = {
  state: "tomando" | "lista" | "fallo";
  attempts: number; // failed tries so far
  error: string | null; // why pictures are missing (lista with error = partial)
  commit: string | null; // the delivery's commit the pictures show
  at: string;
  // PLA-52: the PR head the sweep asked a retake for; a second mismatch on the same head opens the card with the reason.
  for_head?: string | null;
  // PLA-158 (F-27): what a pass in «tomando» waits on (another pass on the project's lane, the delivery copy held by
  // another delivery), in the owner's words; null while it works. The card and the board line show it.
  waiting?: string | null;
  // PLA-I74-10: a photo landed on another page than its view declares. error says which, in the owner's words, and
  // it holds «Aceptar» back (the card and the server's accept).
  wrong?: boolean;
  // PLA-308: the last lines the delivery's copy printed before it failed (scrubbed, as Ver detalle shows them).
  detail?: string | null;
  // PLA-308: the failure was the machine's (the copy did not start, answer or stay up), not the delivery's: the ticket
  // stays In review and the sweep tries again once the machine is quiet.
  machine?: boolean;
  // PLA-308: the quiet retries taken on this day (UTC), at most MAX_QUIET_RETRIES a day.
  retries?: { day: string; n: number };
  // PLA-I101-2: passes whose every view came out the same as before on a step that changes the screen (carried, like
  // retries). The first goes back to Taller; a later one lets the step through, marked sin_foto for the module review.
  blanks?: number;
  sin_foto?: boolean;
  // PLA-327: the pass failed on a step of the delivery's own photo script (a fill, click, follow or scroll that found
  // nothing). Not the machine's: it went back to the builder, and a retake would fail the same way.
  script?: boolean;
  // PLA-I108-3: a step whose before and after come once, with its initiative (src/captures/once.ts): no pass of its
  // own is due, so nothing waits for one.
  initiative?: boolean;
};

async function load(db: Db, slug: string, key: string): Promise<{ p: Project; t: Task } | null> {
  const p = await readerOf(db).get("projects", { slug });
  if (!p) return null;
  const t = await readerOf(db).get("tasks", { projectId: p.id, key });
  return t ? { p, t } : null;
}

/** PLA-I105-4: two commit names are the same commit: equal when both are whole, else the shorter (7 characters or
 * more) is the start of the longer. */
export function sameSha(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toLowerCase();
  const y = (b ?? "").trim().toLowerCase();
  if (x.length < 7 || y.length < 7) return false;
  return x.length === y.length ? x === y : x.length < y.length ? y.startsWith(x) : x.startsWith(y);
}

/** PLA-97: the datos of the initiative's earlier accepted steps (Merged, Released or Done), in step order; none for a
 * standalone ticket. PLA-I73-2: a step delivered and still In review counts too, since a stacked step carries its code. */
export async function earlierDatos(db: Db, t: Pick<Task, "id" | "parentId" | "projectId">): Promise<string[]> {
  if (!t.parentId) return [];
  const rows = await readerOf(db).find("tasks", { projectId: t.projectId, parentId: t.parentId, id: ne(t.id), status: ["Merged", "Released", "Done", "In review"] });
  return rows
    .filter((r) => !!r.muestra?.datos?.trim())
    .sort((a, b) => (a.phase ?? 999) - (b.phase ?? 999) || a.key.localeCompare(b.key, "en", { numeric: true }))
    .map((r) => r.muestra!.datos!);
}

// ---- The read El Probador draws (GET /api/projects/:slug/probador/:key)

// PLA-I105-4: a photo the builder took of its own copy while building (a look), the newest per view and size.
// current: taken with nothing uncommitted, at the step's last commit (when that commit is known).
export type MiraFoto = { id: string; key: string; label: string; path: string; viewport: string; image_url: string; width: number | null; height: number | null; part: { x: number; y: number; w: number; h: number } | null; commit: string | null; dirty: boolean; taken_at: string; current: boolean };
export type ProbadorRead = {
  key: string;
  muestra: Muestra | null;
  state: ProbadorState | null;
  entrega: ReturnType<typeof entregaRead>;
  preguntas: QA[]; // PLA-I52-6
  // PLA-I105-4: whether the step's own commits touch the screen (the stored kind of change, else its diff read from
  // the repo on this machine); null when nobody can tell. The step's page never says «no screen» on a guess.
  toca_pantalla: boolean | null;
  mira: MiraFoto[];
};

// ---- PLA-I105-4: does the step touch the screen, and where does its branch end

export type ProbadorReadDeps = { git?: GitFn; env?: NodeJS.ProcessEnv; now?: () => number; timeoutMs?: number };
type StepGit = { head: string | null; files: string[] | null };
// One answer per (step, last known commit): a page that polls does not run git again. An answer for a known commit
// with a diff that could be read stays; anything else (no commit recorded yet, an unreadable diff) is asked again
// after UNSURE_MS, since the builder may have committed since.
const stepGit = new Map<string, { v: StepGit; until: number }>();
const UNSURE_MS = 60_000;
const STEP_GIT_MAX = 500;
const STEP_GIT_TIMEOUT_MS = 5_000;

/** The step's last commit and the files its own commits change, read from the project's repo on this machine without
 * the network (the refs as they are: the run's worktree shares them, and a push updates origin's). Never throws. */
async function stepGitOf(db: Db, p: Project, t: Task, known: string | null, deps: ProbadorReadDeps): Promise<StepGit> {
  const now = (deps.now ?? Date.now)();
  const id = `${t.id}:${known ?? ""}`;
  const had = stepGit.get(id);
  if (had && had.until > now) return had.v;
  const work = async (): Promise<StepGit> => {
    const branch = (t.branch || t.workspace?.branch || "").trim();
    const repo = repoPathOf(p.slug, p.settings ?? null, deps.env);
    if (!branch || !existsSync(repo)) return { head: known, files: null };
    const real = deps.git ?? defaultGit;
    // changedFiles fetches first; a page read never waits on the network.
    const git: GitFn = (args, cwd) => (args[0] === "fetch" ? Promise.resolve({ code: 0, stdout: "", stderr: "" }) : real(args, cwd));
    const rev = async (ref: string) => {
      const r = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], repo).catch(() => null);
      const sha = r && r.code === 0 ? r.stdout.trim() : "";
      return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
    };
    const head = known ?? (await rev(`refs/heads/${branch}`)) ?? (await rev(`refs/remotes/origin/${branch}`));
    let base = p.settings?.release?.from ?? "main";
    if (t.parentId) {
      const parent = await readerOf(db).get("tasks", { id: t.parentId });
      if (parent?.baseBranch) base = parent.baseBranch;
    }
    // The step's own range, as finish reads it (muestraCheck): on an initiative's one branch, from where the last
    // delivery on it ended to this step's last commit; else the whole branch against its base.
    const range = await stepRangeOf(db, t.id);
    const one = range ? null : t.parentId ? await oneBranchOf(db, t.id) : null;
    const from = range ? (range.from ?? base) : one ? ((await branchEndOf(db, one.initiativeId)) ?? base) : base;
    const to = range ? range.to : one ? (head ?? one.branch) : branch;
    return { head, files: await changedFiles(git, repo, from, to) };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<StepGit>((res) => {
    timer = setTimeout(() => res({ head: known, files: null }), deps.timeoutMs ?? STEP_GIT_TIMEOUT_MS);
  });
  const v = await Promise.race([work().catch((): StepGit => ({ head: known, files: null })), late]);
  clearTimeout(timer);
  if (stepGit.size >= STEP_GIT_MAX) stepGit.clear();
  stepGit.set(id, { v, until: known && v.files ? Number.POSITIVE_INFINITY : now + UNSURE_MS });
  return v;
}

/** The step's last commit as Plania's own records know it: the range finish wrote, else its open pull request's head. */
async function knownHead(db: Db, t: Task): Promise<string | null> {
  const to = (await stepRangeOf(db, t.id))?.to;
  if (to) return to;
  const [pr] = await readerOf(db).find("pullRequests", { taskId: t.id, state: "open" }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 });
  return pr?.headSha ?? null;
}

const VP_ORDER = (vp: string) => (vp === "desktop" ? 0 : vp === "phone" ? 1 : 2);

export async function probadorRead(db: Db, slug: string, key: string, deps: ProbadorReadDeps = {}): Promise<ProbadorRead | null> {
  const got = await load(db, slug, key);
  if (!got) return null;
  const { t } = got;
  // PLA-I105-4: the builder's looks, and whether the step touches the screen. Git is read only when the stored kind
  // of change does not say, or when photos need the step's last commit and no record has it.
  const lookRows = newestFirst(
    await readerOf(db)
      .find("captureStills", { taskId: t.id, side: "mira", status: "ok" })
      .catch((): CaptureStill[] => []),
  );
  let toca: boolean | null = t.cambio ? t.cambio === "se_ve" : null;
  let head: string | null = null;
  try {
    head = await knownHead(db, t);
    if (toca === null || (!head && lookRows.length)) {
      const g = await stepGitOf(db, got.p, t, head, deps);
      head = g.head;
      if (toca === null && g.files) toca = uiFiles(g.files, got.p.settings?.capture?.ui_globs ?? DEFAULT_UI_GLOBS).length > 0;
    }
  } catch {
    // unknown stays unknown
  }
  // PLA-I109-1: after a join the step's head is the commit the join made on the initiative's branch; a clean look of
  // the step's own commit is current for it.
  const own = head ? await ownCommitOf(db, t.id, head).catch(() => null) : null;
  const isCurrent = (commit: string | null) => !head || sameSha(commit, head) || (!!own && sameSha(commit, own));
  const seen = new Set<string>();
  const mira: MiraFoto[] = lookRows
    .filter((r) => {
      const id = `${r.pageKey}\n${r.viewport}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((r) => ({ id: r.id, key: r.pageKey, label: r.pageLabel, path: r.path, viewport: r.viewport, image_url: imageUrl(slug, r.id), width: r.width, height: r.height, part: r.part ?? null, commit: r.commit, dirty: r.dirty, taken_at: r.takenAt.toISOString(), current: !r.dirty && isCurrent(r.commit) }))
    .sort((a, b) => a.key.localeCompare(b.key, "en") || VP_ORDER(a.viewport) - VP_ORDER(b.viewport) || a.viewport.localeCompare(b.viewport, "en"));
  const m = t.muestra ?? null;
  return { key: t.key, muestra: m, state: t.probador ?? null, entrega: entregaRead(slug), preguntas: await preguntasOf(db, got.p, t), toca_pantalla: toca, mira };
}

// PLA-I52-7: the release card's reel. PLA-I109-2: for each ticket the release ships that changes the screen, its
// builder's newest clean photo of the change at desktop width, with the part that changed, so publishing to production
// also shows what users will see. A ticket that changes no screen has no picture.
export type ReelItem = { key: string; title: string; label: string; image_url: string; part?: { x: number; y: number; w: number; h: number } | null; width?: number | null; height?: number | null };
export async function releaseReel(db: Db, projectId: string, slug: string, tickets: { key: string; title: string }[]): Promise<ReelItem[]> {
  const out: ReelItem[] = [];
  for (const tk of tickets.slice(0, 20)) {
    const t = await readerOf(db).get("tasks", { projectId, key: tk.key });
    if (!t?.muestra || t.seVe === false || t.cambio === "no_se_ve") continue;
    const rows = newestFirst(await readerOf(db).find("captureStills", { taskId: t.id, viewport: "desktop", side: "mira", status: "ok", dirty: false }));
    for (const v of t.muestra.vistas) {
      const d = rows.find((r) => r.pageKey === v.key || r.path === v.path);
      if (!d) continue;
      out.push({ key: tk.key, title: tk.title, label: v.label, image_url: imageUrl(slug, d.id), part: d.part ?? null, width: d.width, height: d.height });
      break;
    }
  }
  return out;
}

export function assertKey(key: string): string {
  if (!/^[A-Z][A-Z0-9]*-[A-Z0-9-]+$/.test(key)) throw new ToolError("INVALID_FILTER", { field: "key" });
  return key;
}
