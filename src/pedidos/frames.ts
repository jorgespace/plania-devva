// PLA-I61-2 (La idea abierta): Artist's frames on an idea. Artist draws a canvas on the machine (by default
// ~/plania/canvases/<KEY>/), exports one image per frame and calls attach_frames with each file's path and
// what the frame does and why. Plania copies the bytes into its own store (the request pictures' folder, named by
// sha256) so the screen can show them; it never reads a path outside the canvases folder. PLA-I119-1: frames are kept per round (roundFor).
import { realpathSync, readFileSync, statSync } from "node:fs";
import { defineWords, say } from "../words.js";

// PLA-I2-10: in the install's language (Spanish unchanged).
export const FRAME_WORDS = defineWords({
  es: { notFound: (f: string) => `no encontré ${f}`, outside: (f: string, root: string) => `${f} está fuera de ${root}`, max: (n: number) => `máximo ${n} marcos`, id: "el id del marco es corto: letras, números, punto o guion (T, A1, B3)", size: "la imagen está vacía o pesa más de 5 MB", none: "manda al menos un marco", repeated: "ese id se repite", noName: "falta el nombre del marco", kind: "solo PNG, JPEG o WebP", notIdea: (k: string) => `${k} no es una idea` },
  en: { notFound: (f: string) => `could not find ${f}`, outside: (f: string, root: string) => `${f} is outside ${root}`, max: (n: number) => `at most ${n} frames`, id: "a frame id is short: letters, digits, dot or dash (T, A1, B3)", size: "the image is empty or larger than 5 MB", none: "send at least one frame", repeated: "that id repeats", noName: "the frame has no name", kind: "only PNG, JPEG or WebP", notIdea: (k: string) => `${k} is not an idea` },
});
import os from "node:os";
import path from "node:path";
import type { Db } from "../db/client.js";
import type { IdeaFrame, ImageMime } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { findProject, requireTask } from "../mcp/queries.js";
import { writeTx, type Ctx, type Q } from "../mcp/tx.js";
import { readerOf, uowOf } from "../store/port.js";
import { gt } from "../store/types.js";
import { MAX_IMAGE_BYTES, imageSize, putImageFile, readImageFile, sniffImage } from "./images.js";
import { defaultFolders } from "../folders.js";

export const MAX_FRAMES = 40;
export const FRAMES_ATTACHED = "frames.attached";
// PLA-I88-5: frames reached Plania on 2026-11-17 (PLA-I61-2): a Design doc written before then was never asked for
// frames, and attach_frames did not exist, so its idea has none through no fault of Artist's.
export const FRAMES_SINCE = new Date("2026-11-17T07:20:00Z");
// The owner's «Traer los marcos»: Artist exports the frames of a canvas it already drew, nothing else.
export const FRAMES_ASKED = "idea.marcos";
export const FRAMES_ONLY = "frames only:";
export const framesOnlyReason = (key: string): string =>
  `${FRAMES_ONLY} the owner asked for the frames of a design you already made. The canvas is under ${canvasesRoot()}/${key}/ (one tall image or an HTML page). Export one PNG per frame from it and call attach_frames (key ${key}) with each frame's id, name, group, hace and porque. Do not redraw it, do not call deliver_stage, and do not change the stage or the Design doc. If the canvas folder is missing, say so in a note on the idea and stop`;

export const canvasesRoot = (): string => process.env.PLANIA_CANVASES_ROOT || defaultFolders(os.homedir()).canvases;

export type FrameInput = { id: string; name: string; group?: string; hace?: string; porque?: string; path: string };
// PLA-I119-1: ronda, the round the frame belongs to (1 for the first delivery).
export type FrameView = { id: string; frame: string; name: string; group: string | null; hace: string | null; porque: string | null; url: string; width: number | null; height: number | null; ronda: number };
// The owner's answer on a stop (src/api/company-pedido.ts RESPUESTA; written here to keep this module free of the API).
const ANSWER_EVENT = "idea.respuesta";
// PLA-I119-1: the Diseño answers that ask Artist for another round.
const NEW_ROUND_VERDICTS = ["cambios", "opcion"];

const bad = (frame: string, hint: string) => new ToolError("FRAME_INVALID", { frame, hint });
const FRAME_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/;

// The file's real path, only when it sits inside the canvases folder (after symlinks).
function inside(file: string, frame: string): string {
  let root: string;
  try {
    root = realpathSync(canvasesRoot());
  } catch {
    throw bad(frame, `no existe la carpeta de lienzos ${canvasesRoot()}`);
  }
  const expanded = file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file;
  let real: string;
  try {
    real = realpathSync(path.resolve(root, expanded));
  } catch {
    throw bad(frame, say(FRAME_WORDS).notFound(file));
  }
  if (real !== root && !real.startsWith(root + path.sep)) throw bad(frame, say(FRAME_WORDS).outside(file, canvasesRoot()));
  if (!statSync(real).isFile()) throw bad(frame, `${file} no es un archivo`);
  return real;
}

export function frameUrl(slug: string, key: string, id: string): string {
  return `/api/company/projects/${encodeURIComponent(slug)}/ideas/${encodeURIComponent(key)}/frames/${id}`;
}
const view = (slug: string, key: string, r: IdeaFrame): FrameView => ({
  id: r.id,
  frame: r.frameId,
  name: r.name,
  group: r.grupo,
  hace: r.hace,
  porque: r.porque,
  url: frameUrl(slug, key, r.id),
  width: r.width,
  height: r.height,
  ronda: r.ronda,
});

/** PLA-I119-1: the round this delivery goes to. The latest round is replaced (a re-export, «Traer los marcos») unless
 *  the owner answered Diseño with changes or an option after it was delivered: then it is a new round and the earlier
 *  ones stay. */
export async function roundFor(tx: Q, taskId: string): Promise<{ ronda: number; replace: boolean }> {
  const r = readerOf(tx);
  const [last] = await r.find("ideaFrames", { taskId }, { orderBy: [{ column: "ronda", desc: true }, { column: "createdAt", desc: true }], limit: 1 });
  if (!last) return { ronda: 1, replace: false };
  const answered = (await r.find("events", { taskId, type: ANSWER_EVENT, createdAt: gt(last.createdAt) })).some(
    (e) => e.payload?.stop === "diseno" && NEW_ROUND_VERDICTS.includes(String(e.payload?.verdict)),
  );
  return answered ? { ronda: last.ronda + 1, replace: false } : { ronda: last.ronda, replace: true };
}

export async function attachFrames(db: Db, input: { project: string; key: string; frames: FrameInput[] }, ctx: Ctx) {
  const frames = input.frames ?? [];
  if (frames.length === 0) throw bad("", say(FRAME_WORDS).none);
  if (frames.length > MAX_FRAMES) throw bad("", say(FRAME_WORDS).max(MAX_FRAMES));
  const seen = new Set<string>();
  const files: { f: FrameInput; file: string; mime: ImageMime; bytes: number; size: { width: number; height: number } | null }[] = [];
  const p = await findProject(db, input.project);
  for (const f of frames) {
    if (!FRAME_ID.test(f.id ?? "")) throw bad(String(f.id), say(FRAME_WORDS).id);
    if (seen.has(f.id)) throw bad(f.id, say(FRAME_WORDS).repeated);
    seen.add(f.id);
    if (!f.name?.trim()) throw bad(f.id, say(FRAME_WORDS).noName);
    const real = inside(f.path ?? "", f.id);
    const buf = readFileSync(real);
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) throw bad(f.id, say(FRAME_WORDS).size);
    const mime = sniffImage(buf);
    if (!mime) throw bad(f.id, say(FRAME_WORDS).kind);
    files.push({ f, file: putImageFile(p.slug, buf, mime), mime, bytes: buf.length, size: imageSize(buf, mime) });
  }
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    if (t.kind !== "idea") throw bad("", say(FRAME_WORDS).notIdea(t.key));
    const uow = uowOf(tx);
    const round = await roundFor(tx, t.id);
    if (round.replace) await uow.delete("ideaFrames", { taskId: t.id, ronda: round.ronda });
    const rows: IdeaFrame[] = [];
    for (const [i, x] of files.entries()) {
      rows.push(
        await uow.insert("ideaFrames", {
          projectId: p.id,
          taskId: t.id,
          frameId: x.f.id,
          name: x.f.name.trim(),
          grupo: x.f.group?.trim() || null,
          hace: x.f.hace?.trim() || null,
          porque: x.f.porque?.trim() || null,
          position: i,
          ronda: round.ronda,
          file: x.file,
          mime: x.mime,
          bytes: x.bytes,
          width: x.size?.width ?? null,
          height: x.size?.height ?? null,
          actor: ctx.actor,
        }),
      );
    }
    await emit(FRAMES_ATTACHED, { id: t.id, key: t.key }, { count: rows.length, ronda: round.ronda });
    rows.sort((a, b) => a.position - b.position);
    return { key: t.key, ronda: round.ronda, frames: rows.map((r) => view(p.slug, t.key, r)) };
  });
}

/** Every round's frames, round by round, each in its order. */
export async function listAllFrames(db: Db, slug: string, taskId: string, key: string): Promise<FrameView[]> {
  const rows = await readerOf(db).find("ideaFrames", { taskId }, { orderBy: [{ column: "ronda" }, { column: "position" }] });
  return rows.map((r) => view(slug, key, r));
}
/** The latest round's frames: what Artist delivered last (PLA-I119-1: the earlier rounds are in listAllFrames). */
export async function listFrames(db: Db, slug: string, taskId: string, key: string): Promise<FrameView[]> {
  const all = await listAllFrames(db, slug, taskId, key);
  const last = all.reduce((m, f) => Math.max(m, f.ronda), 0);
  return all.filter((f) => f.ronda === last);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function frameBytes(db: Db, slug: string, key: string, id: string): Promise<{ bytes: Buffer; mime: ImageMime } | null> {
  if (!UUID.test(id)) return null;
  const rd = readerOf(db);
  const r = await rd.get("ideaFrames", { id });
  if (!r) return null;
  // The frame's own project and idea must be the ones the path names.
  const [p, t] = [await rd.get("projects", { id: r.projectId }), await rd.get("tasks", { id: r.taskId })];
  if (!p || !t || p.slug !== slug || t.key !== key) return null;
  const bytes = readImageFile(slug, r.file);
  return bytes ? { bytes, mime: r.mime } : null;
}
