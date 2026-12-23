// A small PNG reader and writer (8-bit RGB/RGBA, not interlaced: what Chrome writes), for the crop of an owner's pin
// (PLA-I52-6). PLA-I109-4: the before-and-after box that used it first is gone with the pass.
import { deflateSync, inflateSync } from "node:zlib";

export type Raster = { width: number; height: number; channels: 3 | 4; data: Buffer };

export function decodePng(png: Buffer): Raster | null {
  if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) return null;
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels: 3 | 4 = 4;
  const idat: Buffer[] = [];
  while (pos + 8 <= png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString("ascii", pos + 4, pos + 8);
    const body = png.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const color = body[9];
      const interlace = body[12];
      if (depth !== 8 || interlace !== 0 || (color !== 2 && color !== 6)) return null;
      channels = color === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (!width || !height || !idat.length) return null;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[o + i - channels]! : 0;
      const b = y > 0 ? out[o - stride + i]! : 0;
      const c = y > 0 && i >= channels ? out[o - stride + i - channels]! : 0;
      let v = line[i]!;
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[o + i] = v & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

// PLA-I52-6: a piece of a still (a pin's crop), written back as PNG (RGB, filter 0).
export function cropRaster(r: Raster, x: number, y: number, w: number, h: number): Raster {
  const x0 = Math.max(0, Math.min(r.width - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(r.height - 1, Math.round(y)));
  const W = Math.max(1, Math.min(r.width - x0, Math.round(w)));
  const H = Math.max(1, Math.min(r.height - y0, Math.round(h)));
  const out = Buffer.alloc(W * H * 3);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const s = ((y0 + j) * r.width + (x0 + i)) * r.channels;
      const d = (j * W + i) * 3;
      out[d] = r.data[s]!;
      out[d + 1] = r.data[s + 1]!;
      out[d + 2] = r.data[s + 2]!;
    }
  return { width: W, height: H, channels: 3, data: out };
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, c]);
}
export function encodePng(r: Raster): Buffer {
  const stride = r.width * 3;
  const rows = Buffer.alloc(r.height * (stride + 1));
  for (let y = 0; y < r.height; y++) {
    rows[y * (stride + 1)] = 0;
    for (let x = 0; x < r.width; x++) {
      const s = (y * r.width + x) * r.channels;
      const d = y * (stride + 1) + 1 + x * 3;
      rows[d] = r.data[s]!;
      rows[d + 1] = r.data[s + 1]!;
      rows[d + 2] = r.data[s + 2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(r.width, 0);
  ihdr.writeUInt32BE(r.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
