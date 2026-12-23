#!/usr/bin/env node
// PLA-I98-1: `pnpm lint` runs oxlint (type-aware, .oxlintrc.json) over the repo and compares what it finds with
// config/lint-baseline.json, the findings that existed when lint arrived. The baseline may only shrink:
// - a file with more findings of a rule than the baseline allows fails, and the new ones are printed;
// - fewer is fine, and `pnpm lint --update` writes the smaller counts (it refuses to write a count that grew).
// Counts are per file and rule, not per line, so editing a file does not move its old findings.
// Plain JavaScript so it starts from any shell, like scripts/with-env.mjs and scripts/test-critical.mjs.
// Later phases add their own checks through CHECKS below (PLA-I98-2 Plania's rules, PLA-I98-3 layers, PLA-I98-4 knip).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASELINE = `${ROOT}config/lint-baseline.json`;
const PATHS = ["src", "scripts", "test", "ui/src"];
const update = process.argv.includes("--update");
// The first baseline is written once, by hand: `pnpm lint --update` with no baseline file yet.
const first = update && !existsSync(BASELINE);

/** oxlint's findings as {file, rule, line, message}. */
export function oxlint(paths = PATHS, extra = []) {
  const bin = `${ROOT}node_modules/oxlint/bin/oxlint`;
  const r = spawnSync(process.execPath, [bin, "--type-aware", "--format", "json", ...extra, ...paths], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    process.stderr.write(r.stdout + r.stderr);
    throw new Error(`oxlint did not answer with JSON (exit ${r.status})`);
  }
  return out.diagnostics.map((d) => ({
    file: d.filename,
    rule: d.code,
    line: d.labels?.[0]?.span?.line ?? 0,
    message: d.message,
  }));
}

/** {"file": {"rule": count}} */
export function count(findings) {
  const c = {};
  for (const f of findings) {
    c[f.file] ??= {};
    c[f.file][f.rule] = (c[f.file][f.rule] ?? 0) + 1;
  }
  return c;
}

/** The findings over the baseline (every finding of a file and rule whose count grew), and the counts that shrank. */
export function compare(findings, baseline) {
  const now = count(findings);
  const over = [];
  const shrunk = [];
  for (const [file, rules] of Object.entries(now)) {
    for (const [rule, n] of Object.entries(rules)) {
      const allowed = baseline[file]?.[rule] ?? 0;
      if (n > allowed) over.push({ file, rule, n, allowed, lines: findings.filter((f) => f.file === file && f.rule === rule) });
    }
  }
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(rules)) {
      const n = now[file]?.[rule] ?? 0;
      if (n < allowed) shrunk.push({ file, rule, n, allowed });
    }
  }
  return { now, over, shrunk };
}

function sorted(c) {
  const out = {};
  for (const file of Object.keys(c).sort()) {
    const rules = {};
    for (const rule of Object.keys(c[file]).sort()) if (c[file][rule] > 0) rules[rule] = c[file][rule];
    if (Object.keys(rules).length) out[file] = rules;
  }
  return out;
}

/**
 * PLA-I98-4: knip in production mode (knip.json): files nothing in the app reaches, exports and types nothing in the
 * app uses (tests do not count), dependencies nobody imports. One finding per item, rule `knip(<kind>)`.
 */
export function knip() {
  const r = spawnSync(process.execPath, [`${ROOT}node_modules/knip/bin/knip.js`, "--production", "--no-progress", "--reporter", "json"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    process.stderr.write(r.stdout + r.stderr);
    throw new Error(`knip did not answer with JSON (exit ${r.status})`);
  }
  const findings = [];
  for (const issue of out.issues ?? []) {
    for (const [kind, v] of Object.entries(issue)) {
      if (kind === "file" || kind === "owners") continue;
      const items = Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v).flat() : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        findings.push({ file: issue.file, rule: `knip(${kind})`, line: item.line ?? 0, message: `${kind}: ${item.name ?? issue.file}` });
      }
    }
  }
  return findings;
}

/** Each check gives its name and findings; all share one baseline, keyed by file and rule. */
const CHECKS = [
  { name: "oxlint", run: () => oxlint() },
  { name: "knip", run: () => knip() },
];

async function main() {
  const started = Date.now();
  const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
  const findings = [];
  for (const check of CHECKS) findings.push(...(await check.run()));
  const { now, over, shrunk } = compare(findings, baseline);
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  if (over.length && !first) {
    console.error(`lint: ${over.length} file and rule pairs have more findings than config/lint-baseline.json allows.`);
    console.error("Fix them, or for a deliberate case add `// oxlint-disable-next-line <rule> -- <why>`.\n");
    for (const o of over) {
      console.error(`${o.file}  ${o.rule}  ${o.n} (baseline ${o.allowed})`);
      for (const l of o.lines) console.error(`  ${o.file}:${l.line}  ${l.message}`);
    }
    if (update) console.error("\n--update refused: the baseline may only shrink.");
    process.exit(1);
  }
  if (update) {
    writeFileSync(BASELINE, JSON.stringify(sorted(now), null, 2) + "\n");
    console.log(`lint: baseline written (${findings.length} findings, ${secs}s).`);
    return;
  }
  if (shrunk.length) {
    console.log(`lint: ${shrunk.length} baseline counts went down. Run \`pnpm lint --update\` to lock them in.`);
  }
  console.log(`lint: ok, ${findings.length} findings, none new (${secs}s).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
