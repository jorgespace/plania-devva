// PLA-I105-2: a builder's run carries the browser when the project can start a copy, and the browser stays on this
// machine (scripts/look-browser-hook.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const runner = await import("../src/runner/runner.js");
// @ts-expect-error a plain script, no types
const { urlProblem } = await import("../scripts/look-browser-hook.mjs");

const base = { role: "taller", lane: "work", capture: true, readOnly: false, trial: false, sketch: false, sealed: false, remote: false };

describe("the builder's browser", () => {
  test("a builder's work run on a project with capture settings carries it, with no connection added by the owner", () => {
    assert.equal(runner.builderBrowser(base), true);
    const cfg = runner.mcpConfig("http://x/mcp", runner.builderBrowser(base) ? runner.browserServer({}) : null) as { mcpServers: Record<string, unknown> };
    assert.deepEqual(Object.keys(cfg.mcpServers), ["plania", "browser"]);
  });

  test("no capture settings, another role, a read-only run, a trial, a sketch, a sealed run and a remote worker go without", () => {
    for (const off of [{ capture: false }, { role: "qa" }, { role: "product-owner" }, { lane: "consulta" }, { readOnly: true }, { trial: true }, { sketch: true }, { sealed: true }, { remote: true }]) assert.equal(runner.builderBrowser({ ...base, ...off }), false, JSON.stringify(off));
  });

  test("the hook matches every browser tool and runs the local-only script", () => {
    const h = runner.builderBrowserHook();
    assert.equal(new RegExp(h.matcher).test("mcp__browser__browser_navigate"), true);
    assert.equal(new RegExp(h.matcher).test("mcp__plania__look"), false);
    assert.ok(h.hooks[0]!.command.includes("look-browser-hook.mjs"));
  });

  test("only this machine's addresses may be opened", () => {
    for (const ok of ["http://localhost:4123/juego", "http://127.0.0.1:3100/", "http://[::1]:3000/x", "about:blank", undefined, ""]) assert.equal(urlProblem(ok), null, String(ok));
    for (const bad of ["https://example.com/", "http://localhost.evil.com/", "file:///etc/hosts", "http://192.168.1.10:3000/", "javascript:alert(1)", "not a url"]) assert.ok(urlProblem(bad), bad);
  });

  test("the script refuses an outside address with exit 2 and lets a local one and a click through", () => {
    const run = (call: unknown) => spawnSync(process.execPath, [runner.BUILDER_BROWSER_HOOK], { input: JSON.stringify(call), encoding: "utf8" });
    const out = run({ tool_name: "mcp__browser__browser_navigate", tool_input: { url: "https://example.com/" } });
    assert.equal(out.status, 2);
    assert.match(out.stderr, /only the copy of your own worktree/);
    assert.equal(run({ tool_name: "mcp__browser__browser_navigate", tool_input: { url: "http://localhost:4123/" } }).status, 0);
    assert.equal(run({ tool_name: "mcp__browser__browser_click", tool_input: { element: "Siguiente", ref: "e3" } }).status, 0);
    assert.equal(run({ tool_name: "mcp__plania__look", tool_input: { url: "https://example.com/" } }).status, 0);
  });
});
