// PLA-346: the three things the kept session asks of the real browser (src/captures/chrome.ts), on a tiny local app:
// a page's signed-in state is read whole, another browser given it is signed in, and a 429 answer is seen.
// Skips where this system has no Chrome.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

const { launchChrome } = await import("../src/captures/chrome.js");
const { supported } = await import("../src/lib/system-support.js");
const skip = !supported("stills") && "no Chrome on this system";

let server: http.Server;
let base = "";
before(async () => {
  server = http.createServer((q, s) => {
    if (q.url === "/entrar") s.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=abc123; Path=/; HttpOnly" }).end("<p>dentro</p>");
    else if (q.url === "/limite") s.writeHead(429, { "content-type": "text/plain" }).end("too many");
    else s.writeHead(200, { "content-type": "text/html" }).end(`<p id="who">${/sid=(\w+)/.exec(q.headers.cookie ?? "")?.[1] ?? "nadie"}</p>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => void server?.close());

test("PLA-346: one browser's session, given to a new browser, is signed in there; a 429 answer is seen", { skip }, async () => {
  const one = await launchChrome();
  let state: Awaited<ReturnType<NonNullable<typeof one.page.session>>>;
  try {
    await one.page.goto(`${base}/entrar`);
    state = await one.page.session!();
    assert.deepEqual(state.map((c) => [c.name, c.value, c.httpOnly]), [["sid", "abc123", true]]);
    const stop = one.page.watch!();
    await one.page.evaluate(`fetch(${JSON.stringify(`${base}/limite`)}).then((r) => r.status)`);
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(stop().includes(429));
  } finally {
    await one.close();
  }
  const two = await launchChrome();
  try {
    await two.page.goto(`${base}/quien`);
    assert.equal(await two.page.evaluate<string>("document.getElementById('who').textContent"), "nadie");
    await two.page.restore!(state);
    await two.page.goto(`${base}/quien`);
    assert.equal(await two.page.evaluate<string>("document.getElementById('who').textContent"), "abc123");
  } finally {
    await two.close();
  }
});
