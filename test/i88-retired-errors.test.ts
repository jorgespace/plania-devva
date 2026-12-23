// PLA-I88-12, PLA-I88-14: the seat cap and the reference cap are gone. Their codes stay in the catalog (removing a code
// breaks the MCP contract) but nothing raises them any more.
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ERRORS } from "../src/mcp/errors.js";

const RETIRED = ["TEAM_FULL", "REFERENCE_LIMIT"] as const;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
}

test("PLA-I88-12/14: the retired cap codes stay in the catalog, say so, and no source raises them", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  for (const code of RETIRED) {
    assert.ok(ERRORS[code], `${code} stays for older clients`);
    assert.match(ERRORS[code][1], /no longer raised/);
    const raisers = sources(src).filter((f) => !f.endsWith(path.join("mcp", "errors.ts")) && readFileSync(f, "utf8").includes(`"${code}"`));
    assert.deepEqual(raisers, [], `${code} is raised nowhere`);
  }
});
