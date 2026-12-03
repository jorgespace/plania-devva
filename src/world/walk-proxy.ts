// PLA-I3-9 (Tu uso es la ley): the preview, opened through Plania so the owner's walk is recorded. One small proxy per
// walk, on a loopback port, in front of the preview's running copy (by default the delivery's copy of the same ticket,
// src/captures/prueba.ts), made like En vivo's (src/captures/vivo.ts):
//
//   - only this machine: it binds 127.0.0.1 and refuses any other peer;
//   - only the owner: every request needs the screen's session cookie (cookies are per host, not per port, so the
//     browser that is signed in to Plania sends it here too). The cookie is taken out before the request reaches the
//     preview;
//   - every HTML page gets the recorder's script tag (src/world/recorder.ts), served from the proxy's own origin
//     (WALK_RECORDER_PATH), so a page's same-origin script rule still lets it run;
//   - the recorder posts to WALK_EVENTS_PATH on the same origin; the proxy hands the batch to onEvents
//     (appendWalkEvents, which cleans every event again).
//
// Nothing is installed or downloaded, no browser extension: a node:http server and the page's own browser.
import http from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { SESSION_COOKIE, verifySession } from "../auth/session.js";
import { isLoopback, localLocation, toCopyOrigin } from "../captures/vivo.js";
import { WALK_WORDS } from "../../ui/src/lib/walk.js";
import { injectRecorder, RECORDER_JS, WALK_EVENTS_PATH, WALK_RECORDER_PATH } from "./recorder.js";

const BODY_MAX = 256 * 1024;
const w = WALK_WORDS.es;

export type WalkProxyInput = { walkId: string; target: number; onEvents: (events: unknown[]) => Promise<unknown> };
type Live = { server: http.Server; port: number; sockets: Set<Socket> };
const lives = new Map<string, Live>();

/** The session cookie's value from a Cookie header, or undefined. */
export function sessionOf(header: string | undefined): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return v.join("=");
  }
  return undefined;
}

/** The Cookie header without Plania's own session, so the preview never sees it. */
export function withoutSession(header: string | undefined): string | undefined {
  const rest = (header ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p && p.split("=")[0] !== SESSION_COOKIE);
  return rest.length ? rest.join("; ") : undefined;
}

const text = (res: http.ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8") => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
};

function readBody(req: http.IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > BODY_MAX) {
        resolve(null);
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

function handler(input: WalkProxyInput) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!isLoopback(req.socket.remoteAddress)) return text(res, 403, w.noSession);
    if (!verifySession(sessionOf(req.headers.cookie))) return text(res, 401, w.noSession);
    const url = req.url ?? "/";
    const pathOnly = url.split("?")[0];
    if (pathOnly === WALK_RECORDER_PATH && req.method === "GET") return text(res, 200, RECORDER_JS, "application/javascript; charset=utf-8");
    if (pathOnly === WALK_EVENTS_PATH) {
      if (req.method !== "POST") return text(res, 405, "");
      const body = await readBody(req);
      let events: unknown;
      try {
        events = body === null ? null : (JSON.parse(body) as { events?: unknown }).events;
      } catch {
        events = null;
      }
      if (!Array.isArray(events)) return text(res, 400, JSON.stringify({ error: "INVALID_BODY" }), "application/json");
      try {
        return text(res, 200, JSON.stringify(await input.onEvents(events)), "application/json");
      } catch (e) {
        const code = (e as { code?: string }).code ?? "WALK_FAILED";
        return text(res, (e as { status?: number }).status ?? 409, JSON.stringify({ error: code }), "application/json");
      }
    }
    const proxyPort = (req.socket.localPort ?? 0) as number;
    const headers = { ...req.headers, host: `localhost:${input.target}`, "accept-encoding": "identity" } as http.OutgoingHttpHeaders;
    for (const k of ["origin", "referer"] as const) {
      const v = toCopyOrigin(req.headers[k], proxyPort, input.target);
      if (v) headers[k] = v;
    }
    const cookie = withoutSession(req.headers.cookie);
    if (cookie) headers.cookie = cookie;
    else delete headers.cookie;
    const up = http.request({ host: "127.0.0.1", port: input.target, method: req.method, path: url, headers }, (r) => {
      const out = { ...r.headers };
      if (typeof out.location === "string") out.location = localLocation(out.location, input.target);
      const html = String(out["content-type"] ?? "").includes("text/html") && !out["content-encoding"];
      if (!html) {
        res.writeHead(r.statusCode ?? 502, out);
        r.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => {
        const page = Buffer.from(injectRecorder(Buffer.concat(chunks).toString("utf8")), "utf8");
        delete out["content-length"];
        delete out["transfer-encoding"];
        res.writeHead(r.statusCode ?? 200, { ...out, "content-length": String(page.length), "cache-control": "no-store" });
        res.end(page);
      });
    });
    up.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(w.noPreview);
    });
    req.pipe(up);
  };
}

/** Starts the proxy for one walk (or returns the running one): its loopback port. */
export async function startWalkProxy(input: WalkProxyInput): Promise<{ port: number }> {
  const had = lives.get(input.walkId);
  if (had) return { port: had.port };
  const server = http.createServer((req, res) => void handler(input)(req, res));
  const sockets = new Set<Socket>();
  // The preview's live reload: upgrades pass straight through, for the owner only.
  server.on("upgrade", (req, socket: Socket, head) => {
    if (!isLoopback(socket.remoteAddress) || !verifySession(sessionOf(req.headers.cookie))) return socket.destroy();
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    const up = connect(input.target, "127.0.0.1", () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i]!;
        const lower = k.toLowerCase();
        if (lower === "cookie") {
          const c = withoutSession(req.rawHeaders[i + 1]);
          if (c) lines.push(`${k}: ${c}`);
        } else lines.push(`${k}: ${lower === "host" ? `localhost:${input.target}` : req.rawHeaders[i + 1]}`);
      }
      up.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  lives.set(input.walkId, { server, port, sockets });
  return { port };
}

export const walkProxyPort = (walkId: string): number | null => lives.get(walkId)?.port ?? null;

/** Stops a walk's proxy: every connection ends, the wait is bounded. */
export async function stopWalkProxy(walkId: string): Promise<void> {
  const l = lives.get(walkId);
  if (!l) return;
  lives.delete(walkId);
  const closed = new Promise<void>((resolve) => l.server.close(() => resolve()));
  l.server.closeAllConnections?.();
  for (const s of l.sockets) s.destroy();
  await Promise.race([closed, new Promise<void>((resolve) => setTimeout(resolve, 2_000).unref?.())]);
}

export async function stopAllWalkProxies(): Promise<void> {
  for (const id of [...lives.keys()]) await stopWalkProxy(id);
}
