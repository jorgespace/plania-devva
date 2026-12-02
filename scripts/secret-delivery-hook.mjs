#!/usr/bin/env node
// PLA-I76-2: a run never commits, pushes or opens a PR with a secret in it. A PreToolUse hook on Bash in the run's own
// settings file (never in the product repo) calls this script with the rules src/lib/scan/delivery.ts wrote into the
// run's temp folder: the token patterns, and every secret value Plania holds as a salted sha256 (the values themselves
// never reach the run). On `git commit` it reads what the commit would take (tracked changes and new files); on
// `git push` and `gh pr create` every change since the base branch. A finding blocks the call (exit 2) and names the
// file, the line and the rule, never the value.
// usage: node secret-delivery-hook.mjs <rules.json>   (the hook's JSON arrives on stdin)
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

let cfg;
try {
  cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
} catch {
  // PLA-I76-2: no rules file means the run was set up wrong; refuse rather than let a delivery through unchecked.
  cfg = null;
}
let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {
  process.exit(0);
}
const command = String(input?.tool_input?.command ?? "");
const cwd = String(input?.cwd ?? process.cwd());
const committing = /\bgit\b[^;&|\n]*\bcommit\b/.test(command);
const sending = /\bgit\b[^;&|\n]*\bpush\b/.test(command) || /\bgh\s+pr\s+(create|edit)\b/.test(command);
if (!committing && !sending) process.exit(0);
if (!cfg) {
  process.stderr.write("Plania: the secret check for this run is missing, so nothing may be committed or pushed. Stop and report it.\n");
  process.exit(2);
}

const git = (args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const tryGit = (args) => {
  try {
    return git(args);
  } catch {
    return null;
  }
};
const DIFF = ["diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames"];

function addedLines(diff) {
  const lines = [];
  const files = [];
  let file = null;
  let next = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim();
      file = p === "/dev/null" ? null : p.replace(/^b\//, "");
      if (file) files.push(file);
      continue;
    }
    if (raw.startsWith("--- ") || raw.startsWith("diff --git ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (!file) continue;
    if (raw.startsWith("+")) lines.push({ file, line: next++, text: raw.slice(1) });
    else if (raw.startsWith(" ")) next++;
  }
  return { lines, files };
}

let diff = "";
const extra = [];
if (sending) {
  diff = tryGit([...DIFF, `origin/${cfg.base}...HEAD`]) ?? tryGit([...DIFF, "@{upstream}...HEAD"]) ?? tryGit([...DIFF, "HEAD~1", "HEAD"]) ?? "";
}
if (committing) {
  // What `git add … && git commit` would take: every tracked change and every new file git does not ignore.
  diff += "\n" + (tryGit([...DIFF, "HEAD"]) ?? tryGit([...DIFF, "--cached"]) ?? "");
  for (const f of (tryGit(["ls-files", "--others", "--exclude-standard", "-z"]) ?? "").split("\0").filter(Boolean)) {
    const full = path.join(cwd, f);
    try {
      if (statSync(full).size > 2_000_000) continue;
      const text = readFileSync(full, "utf8");
      extra.push({ file: f, lines: text.split(/\r?\n/) });
    } catch {
      // unreadable: skip
    }
  }
}

const { lines, files } = addedLines(diff);
for (const x of extra) {
  files.push(x.file);
  x.lines.forEach((text, i) => lines.push({ file: x.file, line: i + 1, text }));
}

const patterns = cfg.patterns.map((p) => ({ rule: p.rule, re: new RegExp(p.source, p.flags) }));
const credentialUrl = new RegExp(cfg.credentialUrl, "gi");
const placeholder = new RegExp(cfg.placeholder, "i");
const hashes = new Set(cfg.hashes);
// A fixture line marked `gitleaks:allow` skips the shape rules; a value Plania holds is still caught.
const allowMarker = cfg.allowMarker ? new RegExp(cfg.allowMarker) : null;
const hash = (v) => createHash("sha256").update(cfg.salt, "utf8").update(v, "utf8").digest("hex");
const envFile = (p) => {
  const name = p.split("/").pop() ?? "";
  return /^\.env(?:\.[A-Za-z0-9_-]+)?$/.test(name) && !/\.(?:example|sample|template|dist)$/i.test(name);
};
function candidates(text) {
  const out = new Set();
  for (const run of text.split(/[^A-Za-z0-9_\-+/=.~%:@!#$^&*]+/)) {
    if (run.length < 6) continue;
    out.add(run);
    for (const part of run.split(/[=:/@]+/)) if (part.length >= 6) out.add(part);
  }
  return out;
}

const findings = [];
for (const f of new Set(files)) if (envFile(f)) findings.push({ file: f, line: 0, rule: "env-file" });
for (const l of lines) {
  if (l.text.length > 20_000) continue;
  const marked = !!allowMarker && allowMarker.test(l.text);
  for (const p of marked ? [] : patterns) {
    p.re.lastIndex = 0;
    if (p.re.test(l.text)) findings.push({ file: l.file, line: l.line, rule: p.rule });
  }
  for (const m of marked ? [] : l.text.matchAll(credentialUrl)) {
    let pw = m[2];
    try {
      pw = decodeURIComponent(pw);
    } catch {
      // as written
    }
    if (!placeholder.test(pw)) findings.push({ file: l.file, line: l.line, rule: "credential-url" });
  }
  if (hashes.size) for (const c of candidates(l.text)) if (hashes.has(hash(c))) {
    findings.push({ file: l.file, line: l.line, rule: "plania-known-secret" });
    break;
  }
}

if (!findings.length) process.exit(0);
const shown = findings.slice(0, 12).map((f) => `  ${f.file}${f.line ? `:${f.line}` : ""}  ${f.rule}`).join("\n");
process.stderr.write(
  `Plania: this ${sending ? "push" : "commit"} carries a secret, so it was stopped (the value is not shown):\n${shown}${findings.length > 12 ? `\n  …and ${findings.length - 12} more` : ""}\n` +
    "Take it out of the code: read it from the environment at run time instead, keep env files out of git (.gitignore), and if it is already in an earlier commit, rewrite that commit. Never print or copy the value.\n",
);
process.exit(2);
