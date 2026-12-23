// The builder's photos of its change are the step's photos (PLA-I108-3, PLA-I109-2).
//
// No step gets a photo pass after finish any more (PLA-I109-4 deleted it, and the close's before-and-after pass): a
// screen step's builder looks at the delivered commit (look), and those photos, framed on the part that changed, are
// what the owner sees and what closes its visual Done-when items.
//
//   photosOnce(db, t)                   the initiative whose copy a step looks at (one branch), or null
//   stepLookProof(tx, id, muestra, c)   per muestra view, the builder's good photos of the delivered commit
//   requireChangePhotos(tx, id, m, c)   finish: both sizes of every view, with the part found, or refuse
//   closeWithLooks(tx, emit, ...)       finish: tick the open visual items with those photos, or refuse
//   onceState(commit)                   the photo state such a step carries (nothing waits for photos)
import type { Project, Task } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import type { Ctx, Emit, Q } from "../mcp/tx.js";
import { isVisualCheck } from "../mcp/visual-check.js";
import { oneBranchOf, type OneBranch } from "../runner/one-branch.js";
import { readerOf, uowOf } from "../store/port.js";
import type { Muestra } from "./muestra.js";
import { newestFirst } from "./store.js";

/** The initiative a step builds on one branch with: its builder looks at the initiative's copy. */
export async function photosOnce(db: Q, t: Pick<Task, "id" | "parentId">): Promise<OneBranch | null> {
  return t.parentId ? oneBranchOf(db, t.id) : null;
}

const sameCommit = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (!a || !b) return true; // unknown on one side: the still's ticket is the tie (as photoProof reads it)
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x.length <= y.length ? y.startsWith(x) : x.startsWith(y);
};

export type LookProof = {
  views: { key: string; label: string; path: string; ok: number; still_ids: string[] }[];
  /** The views with no good photo: none taken, every one failed, of another commit, or with uncommitted changes. */
  missing: { key: string; label: string; path: string }[];
  still_ids: string[];
};

/** For each view of the muestra, the builder's own photos (look) that came out, of the delivered commit, taken with a
 * clean folder. A view is matched by its key, else by its path. */
export async function stepLookProof(tx: Q, taskId: string, muestra: Pick<Muestra, "vistas">, commit: string | null | undefined): Promise<LookProof> {
  const rows = newestFirst(await readerOf(tx).find("captureStills", { taskId, side: "mira", status: "ok", dirty: false }));
  const good = rows.filter((r) => !!r.commit && sameCommit(r.commit, commit));
  const views = muestra.vistas.map((v) => {
    const mine = good.filter((r) => r.pageKey === v.key || r.path === v.path);
    return { key: v.key, label: v.label, path: v.path, ok: mine.length, still_ids: mine.map((r) => r.id) };
  });
  return { views, missing: views.filter((v) => v.ok === 0).map(({ key, label, path }) => ({ key, label, path })), still_ids: [...new Set(views.flatMap((v) => v.still_ids))] };
}

/** PLA-I109-2: the sizes every view of a delivery is photographed at. */
export const CHANGE_SIZES = ["desktop", "phone"] as const;

export type ChangePhotosProof = {
  /** Views with no good photo of the delivered commit at one or more sizes. */
  missing: { key: string; path: string; sizes: string[] }[];
  /** Views whose good photo did not find its part (scroll matched nothing). */
  noPart: { key: string; path: string; scroll: string | null; sizes: string[] }[];
};

/** PLA-I109-2: the builder's photos a screen delivery needs: for every muestra view, at desktop and phone, a photo that
 *  came out, of the delivered commit, taken with nothing uncommitted, that found the view's part. A view is matched by
 *  its key, else by its path. */
export async function changePhotosProof(tx: Q, taskId: string, muestra: Pick<Muestra, "vistas">, commit: string | null | undefined): Promise<ChangePhotosProof> {
  const rows = newestFirst(await readerOf(tx).find("captureStills", { taskId, side: "mira", status: "ok", dirty: false }));
  const good = rows.filter((r) => !!r.commit && sameCommit(r.commit, commit));
  const missing: ChangePhotosProof["missing"] = [];
  const noPart: ChangePhotosProof["noPart"] = [];
  for (const v of muestra.vistas) {
    const mine = good.filter((r) => r.pageKey === v.key || r.path === v.path);
    const lacking = CHANGE_SIZES.filter((size) => !mine.some((r) => r.viewport === size));
    if (lacking.length) missing.push({ key: v.key, path: v.path, sizes: [...lacking] });
    // The newest photo of each size is the one the owner sees: it must have found the part.
    const partless = CHANGE_SIZES.filter((size) => {
      const newest = mine.find((r) => r.viewport === size);
      return newest && !newest.part;
    });
    if (partless.length) noPart.push({ key: v.key, path: v.path, scroll: v.scroll ?? null, sizes: [...partless] });
  }
  return { missing, noPart };
}

/** PLA-I109-2: finish refuses a screen delivery without its photos (CHANGE_PHOTOS_MISSING) or with photos that did not
 *  find their part (PHOTO_PART_MISSING), while the builder's copy is warm and a look fixes it. */
export async function requireChangePhotos(tx: Q, taskId: string, muestra: Pick<Muestra, "vistas">, commit: string | null | undefined): Promise<void> {
  const proof = await changePhotosProof(tx, taskId, muestra, commit);
  if (proof.missing.length)
    throw new ToolError("CHANGE_PHOTOS_MISSING", {
      missing: proof.missing,
      commit: commit ?? null,
      hint: `commit everything, then call look {key, views} with every view of the muestra (each with its scroll) and open the stills; a photo counts when it came out, of the commit you deliver, with nothing uncommitted. Missing: ${proof.missing.map((v) => `${v.path} (${v.sizes.join(", ")})`).join("; ")}`,
    });
  if (proof.noPart.length)
    throw new ToolError("PHOTO_PART_MISSING", {
      missing: proof.noPart,
      hint: `the photo found nothing for the view's scroll: fix the selector (or the page), look again, then finish. ${proof.noPart.map((v) => `${v.path}: ${v.scroll ?? "no scroll"}`).join("; ")}`,
    });
}

const LOOK_EVENTS = ["look.taken", "look.failed"];

/** finish, on a builder's run, for a step whose photos come once with its initiative. The visual items still open
 *  - are ticked by one visual result that carries the builder's photos, when every view of the muestra has a good one;
 *  - are refused (VISUAL_NEEDS_PHOTO, naming the views) when the builder looked and a view has no good photo: a look
 *    whose photos all failed, or taken before the last commit or over uncommitted changes, proves nothing;
 *  - are left for the caller when the builder never looked (it is told to) or when its last look failed on the
 *    machine (LOOK_FAILED): then they stay open for the owner, who reads the photos.
 * Returns the item numbers it ticked. */
export async function closeWithLooks(
  tx: Q,
  emit: Emit,
  p: Pick<Project, "slug">,
  t: Pick<Task, "id" | "key" | "branch">,
  muestra: Pick<Muestra, "vistas"> | null | undefined,
  commit: string | null | undefined,
  ctx: Ctx,
  opts: { public_url?: string } = {},
): Promise<number[]> {
  if (!muestra?.vistas.length) return [];
  const open = (await readerOf(tx).find("checks", { taskId: t.id, done: false, waivedAt: null }, { orderBy: [{ column: "n" }] })).filter((c) => isVisualCheck(c.text));
  if (!open.length) return [];
  const proof = await stepLookProof(tx, t.id, muestra, commit);
  if (proof.missing.length) {
    const [last] = await readerOf(tx).find("events", { taskId: t.id, type: LOOK_EVENTS }, { orderBy: [{ column: "createdAt", desc: true }, { column: "id", desc: true }], limit: 1 });
    if (!last || last.type === "look.failed") return [];
    throw new ToolError("VISUAL_NEEDS_PHOTO", {
      ns: open.map((c) => c.n),
      views: proof.missing.map((v) => v.path),
      commit: commit ?? null,
      hint: `no good photo of ${proof.missing.map((v) => v.path).join(", ")} at the commit you deliver: a photo counts when it came out (status ok), was taken after your last commit and with nothing uncommitted in the folder. Commit, call look {key, views} with every view of the muestra, open the stills, then finish again. This step gets no photo pass of its own: these photos are what closes its visual items.`,
    });
  }
  const base = (opts.public_url ?? process.env.PLANIA_PUBLIC_URL ?? "http://127.0.0.1:3737").replace(/\/$/, "");
  const uow = uowOf(tx);
  const r = await uow.insert("results", {
    taskId: t.id,
    kind: "visual",
    verdict: "pass",
    cite: `The builder's own photos of the delivered commit, taken with a clean folder: ${proof.still_ids.length} of ${proof.views.length === 1 ? "1 view" : `${proof.views.length} views`}.`,
    commit: commit?.trim().toLowerCase() || null,
    branch: t.branch ?? null,
    attachments: proof.still_ids.slice(0, 24).map((id) => `${base}/api/projects/${p.slug}/captures/${id}.png`),
    actor: ctx.actor,
  });
  for (const c of open) {
    await uow.update("checks", { id: c.id }, { done: true, doneAt: uow.now, doneBy: ctx.actor, evidenceId: r.id, waitingPhotosAt: null });
    await emit("check.set", t, { n: c.n, text: c.text, done: true, evidence_id: r.id, source: "builder_look" });
  }
  await emit("result.added", t, { result_id: r.id, kind: "visual", verdict: "pass", cite: r.cite, checks: open.map((c) => c.n) });
  return open.map((c) => c.n);
}

/** The photo state of a step delivered with its builder's photos: settled, nothing pending, no note. */
export const onceState = (commit: string | null) => ({ state: "lista" as const, attempts: 0, error: null, commit, initiative: true as const, at: new Date().toISOString() });
