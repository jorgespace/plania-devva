// PLA-I122: the photos Light asks for (wanted_photos in the sync answer). Each is the still the builder took, shrunk to
// a JPEG and sent alone to POST /api/photos, signed like a sync. Only photos the snapshot just named can go: `sources`
// is what buildLightSnapshot filled, so nothing else on this machine is reachable by an id Light makes up.
import sharp from "sharp";
import type { Db } from "../db/client.js";
import { stillFile } from "../captures/store.js";
import { PHOTO_BYTES_MAX, SCHEMA_VERSION } from "../lib/light-contract.js";
import type { PhotoSource } from "./cards.js";

/** Photos sent after one sync; the rest are asked for again by the next. */
export const PHOTOS_PER_SYNC = 12;

/** The still as a JPEG Light can hold: at most 1400 px wide and 5000 tall, smaller again when it is still too heavy. */
export async function jpegOf(png: Buffer): Promise<Buffer | null> {
  for (const [width, quality] of [[1400, 75], [1000, 65], [700, 55]] as const) {
    const out = await sharp(png).resize({ width, height: 5000, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= PHOTO_BYTES_MAX) return out;
  }
  return null;
}

/** Sends the wanted photos one by one; stops at the first that Light does not take. Returns how many went. */
export async function sendPhotos(db: Db, wanted: string[], sources: Map<string, PhotoSource>, post: (body: string) => Promise<number>): Promise<number> {
  let sent = 0;
  for (const id of wanted.filter((w) => sources.has(w)).slice(0, PHOTOS_PER_SYNC)) {
    const at = sources.get(id)!;
    const png = await stillFile(db, at.slug, at.still);
    const jpeg = png ? await jpegOf(png).catch(() => null) : null;
    if (!jpeg) continue;
    if ((await post(JSON.stringify({ schema_version: SCHEMA_VERSION, id, jpeg: jpeg.toString("base64") }))) !== 200) break;
    sent += 1;
  }
  return sent;
}
