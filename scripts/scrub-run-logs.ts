// PLA-I76-4: hide secrets in the run logs already on disk (one JSON line per stream event). A run that printed its
// environment before PLA-I2-13, or read an app's env file, left values in its log. Dry run by default: it lists each
// log and how many lines it would change, never the values. --write replaces those lines in place (mode kept); every
// line stays valid JSON, since only characters inside strings change.
//
//   pnpm scrub:run-logs [--write] [--dir <folder>]
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { knownSecrets, scrubText } from "../src/lib/scan/delivery.js";
import { defaultRunLogDir } from "../src/lib/run-dirs.js";

export type LogScrub = { file: string; lines: number };

/** Scrubs every .jsonl (and its .exit file) in dir; returns the files that held something. */
export function scrubRunLogs(dir: string, known: string[], write: boolean): LogScrub[] {
  const out: LogScrub[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names.filter((n) => n.endsWith(".jsonl") || n.endsWith(".exit")).sort()) {
    const file = path.join(dir, name);
    const text = readFileSync(file, "utf8");
    let changed = 0;
    const lines = text.split("\n").map((line) => {
      const next = scrubText(line, known);
      if (next !== line) changed++;
      return next;
    });
    if (!changed) continue;
    out.push({ file: name, lines: changed });
    if (write) writeFileSync(file, lines.join("\n"), { mode: statSync(file).mode & 0o777 });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const at = args.indexOf("--dir");
  const dir = at >= 0 && args[at + 1] ? args[at + 1]! : defaultRunLogDir();
  const found = scrubRunLogs(dir, knownSecrets(process.env), write);
  for (const f of found) console.log(`${write ? "scrubbed" : "would scrub"}  ${f.lines} line(s)  ${f.file}`);
  console.log(found.length ? `${found.length} log(s) ${write ? "scrubbed" : "hold secrets; run again with --write to hide them"} in ${dir}` : `no secrets found in ${dir}`);
}
