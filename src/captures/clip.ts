// PLA-I3-10 (Video de prueba): where a behaviour's clip is kept and what a clip must be.
//
// No video encoder is on the machine (no ffmpeg, no encoder package) and Plania adds no dependency, so a clip is an
// ordered set of paired frames: each frame is two PNGs, the old version (left) and the new one (right), with how long
// it stays on screen. The manifest is the frames list on the scenario_clips row; the PNGs are stored like stills
// (src/captures/store.ts): under the capture folder, one folder per project, named by sha256, in a clips/ folder of
// their own so the stills' prune (which removes top-level PNGs no still points at) never touches them.
//
// The verifier takes the frames from the change's preview (open_world) with invented people, saves them as PNG files
// in the change's video folder (clipFolder) and passes their names. checkClip refuses, from the bytes and the
// timings alone: no frame, too many, a frame missing a side, a file that is not a PNG or too big, a timing out of
// range, a clip of 30 seconds or more, and a clip whose two sides are the same picture in every frame (one-sided).
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { imageSize, sniffImage } from "../pedidos/images.js";
import { worktreeRoot } from "../runner/worktree.js";
import type { ClipFrameRow, ClipSide } from "../db/schema.js";
import { capturesDir } from "./store.js";

/** A clip lasts less than this (strictly). */
export const CLIP_MAX_MS = 30_000;
export const CLIP_MAX_FRAMES = 60;
export const FRAME_MIN_MS = 100;
export const FRAME_MAX_MS = 10_000;
export const FRAME_MAX_BYTES = 3 * 1024 * 1024;
const FILE = /^[0-9a-f]{64}\.png$/;

export type ClipFrameIn = { old: Buffer | null; new: Buffer | null; ms: number };
export type ClipRefusal = "no_frames" | "too_many" | "timing" | "too_long" | "one_sided" | "not_png" | "too_big";
export type ClipCheck = { ok: true; durationMs: number } | { ok: false; reason: ClipRefusal; frame?: number; hint: string };

/** What the server accepts as a clip, from bytes and timings only (pure). */
export function checkClip(frames: ClipFrameIn[]): ClipCheck {
  if (!frames.length) return { ok: false, reason: "no_frames", hint: "send at least one pair of frames" };
  if (frames.length > CLIP_MAX_FRAMES) return { ok: false, reason: "too_many", hint: `at most ${CLIP_MAX_FRAMES} frames` };
  let total = 0;
  for (const [i, f] of frames.entries()) {
    if (!f.old?.length || !f.new?.length) return { ok: false, reason: "one_sided", frame: i, hint: "every frame has the old version (left) and the new one (right)" };
    for (const b of [f.old, f.new]) {
      if (sniffImage(b) !== "image/png") return { ok: false, reason: "not_png", frame: i, hint: "frames are PNG files" };
      if (b.length > FRAME_MAX_BYTES) return { ok: false, reason: "too_big", frame: i, hint: `a frame side is at most ${FRAME_MAX_BYTES} bytes` };
    }
    if (!Number.isInteger(f.ms) || f.ms < FRAME_MIN_MS || f.ms > FRAME_MAX_MS) return { ok: false, reason: "timing", frame: i, hint: `ms is a whole number from ${FRAME_MIN_MS} to ${FRAME_MAX_MS}` };
    total += f.ms;
  }
  if (total >= CLIP_MAX_MS) return { ok: false, reason: "too_long", hint: `the clip lasts ${total} ms; it must be under ${CLIP_MAX_MS} ms` };
  // Old and new the same picture in every frame: the clip shows one side only, so it shows nothing of the change.
  if (frames.every((f) => f.old!.equals(f.new!))) return { ok: false, reason: "one_sided", hint: "the old and the new side are the same picture in every frame" };
  return { ok: true, durationMs: total };
}

/** The folder where the verifier leaves a change's frames before record_clip: <worktrees>/<slug>/_mundo-<key>-video. */
export function clipFolder(slug: string, key: string, env: NodeJS.ProcessEnv = process.env): string {
  return path.join(worktreeRoot(env), slug, `_mundo-${key}-video`);
}

/** A frame file's bytes, only when it sits inside the change's video folder (after symlinks); null otherwise. */
export function readFrameFile(folder: string, name: string): Buffer | null {
  let root: string;
  let real: string;
  try {
    root = realpathSync(folder);
    real = realpathSync(path.resolve(root, name));
  } catch {
    return null;
  }
  if (!real.startsWith(root + path.sep) || !statSync(real).isFile()) return null;
  return readFileSync(real);
}

function clipsDir(slug: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`bad project slug ${slug}`);
  return path.join(capturesDir(), slug, "clips");
}

/** Writes one frame side once (content-addressed) and says what it is. */
export function putClipFile(slug: string, png: Buffer): ClipSide {
  const file = `${createHash("sha256").update(png).digest("hex")}.png`;
  const dir = clipsDir(slug);
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, file);
  if (!existsSync(target)) {
    const tmp = path.join(dir, `.${file}.${randomUUID()}.tmp`);
    writeFileSync(tmp, png);
    renameSync(tmp, target);
  }
  const size = imageSize(png, "image/png");
  return { file, width: size?.width ?? null, height: size?.height ?? null, bytes: png.length };
}

export function readClipFile(slug: string, file: string): Buffer | null {
  if (!FILE.test(file)) return null;
  const p = path.join(clipsDir(slug), file);
  return existsSync(p) ? readFileSync(p) : null;
}

/** The manifest stored on the row: each checked frame's two sides put in the store. */
export function storeClip(slug: string, frames: ClipFrameIn[]): ClipFrameRow[] {
  return frames.map((f) => ({ ms: f.ms, old: putClipFile(slug, f.old!), new: putClipFile(slug, f.new!) }));
}
