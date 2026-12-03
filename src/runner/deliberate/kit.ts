// PLA-I3-16 «Pensarlo mejor»: what the drafts, the critic and the judge are told, read from kit/deliberate/. The sides
// a draft looks from and the judge's rubric are data there, never written into this code (docs/deliberate.md).
//   kit/deliberate/sides.json   {default: [key...], sides: {<key>: {title, lens}}}
//   kit/deliberate/draft.md     the draft's system prompt
//   kit/deliberate/critic.md    the critic's
//   kit/deliberate/judge.md     the judge's
//   kit/deliberate/rubric.md    the written rubric the judge receives, with the checks the code runs on its answer
import { readFileSync } from "node:fs";
import path from "node:path";
import { kitRoot, sha } from "../kit.js";

export type Side = { key: string; title: string; lens: string };
export type Step = "draft" | "critic" | "judge";

const dir = (env: NodeJS.ProcessEnv) => path.join(kitRoot(env), "deliberate");

export function sidesOf(env: NodeJS.ProcessEnv = process.env): { default: string[]; sides: Record<string, Side> } {
  const raw = JSON.parse(readFileSync(path.join(dir(env), "sides.json"), "utf8")) as { default?: unknown; sides?: Record<string, { title?: unknown; lens?: unknown }> };
  const sides: Record<string, Side> = {};
  for (const [key, v] of Object.entries(raw.sides ?? {})) {
    if (typeof v?.title === "string" && typeof v?.lens === "string" && v.lens.trim()) sides[key] = { key, title: v.title, lens: v.lens.trim() };
  }
  const def = Array.isArray(raw.default) ? raw.default.filter((k): k is string => typeof k === "string" && k in sides) : [];
  return { default: def, sides };
}

/** A step's system prompt, with its version (the file's hash) for the record. */
export function systemOf(step: Step, env: NodeJS.ProcessEnv = process.env): { text: string; version: string } {
  const text = readFileSync(path.join(dir(env), `${step}.md`), "utf8").trim();
  return { text, version: sha(text) };
}

export function rubricOf(env: NodeJS.ProcessEnv = process.env): { text: string; version: string } {
  const text = readFileSync(path.join(dir(env), "rubric.md"), "utf8").trim();
  return { text, version: sha(text) };
}
