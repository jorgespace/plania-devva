// PLA-I3-16 «Pensarlo mejor»: how one draft, the critic or the judge runs. The procedure (procedure.ts) only ever calls
// a ThinkEngine with one ThinkCall; tests hand it a fake one and see exactly what each run was given.
//
// The real one starts a new `claude -p` through the engine port (src/runner/engine/: El motor when one answers, else
// the wrapper), with the environment every run gets (runEnv: on the plan's sign-in, any per-token API key is stripped).
// Each run is a clean context:
//   - a new run id and a new empty temp folder of its own, outside every repo, removed when it ends: no other run's
//     files are there to read, and it has no tool to read them anyway;
//   - no tools at all (--tools "", every tool denied in its settings), no MCP server (an empty --strict-mcp-config);
//   - no session: --no-session-persistence, never --resume or --continue, so nothing it thought carries to another run;
//   - its answer as validated JSON (--json-schema), read from the run's stream.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { resolveClaudeBin } from "../../lib/claude-bin.js";
import { motorDirOf, startRun } from "../engine/index.js";
import { runEnv } from "../run-env.js";
import { StreamReader, totalOf } from "../stream.js";
import { RUN_TIMEOUT_MS } from "./caps.js";
import type { Step } from "./kit.js";

/** Everything one run is given. Nothing else reaches it. */
export type ThinkCall = { step: Step; label: string; system: string; prompt: string; schema: object };
export type ThinkOutput = { output: unknown; tokens: number | null };
export type ThinkEngine = (call: ThinkCall) => Promise<ThinkOutput>;

export const THINK_MAX_TURNS = 4;

export function thinkArgs(input: { prompt: string; systemPromptPath: string; settingsPath: string; mcpConfigPath: string; schema: object; model?: string | null }): string[] {
  return [
    "-p",
    input.prompt,
    "--append-system-prompt-file",
    input.systemPromptPath,
    "--output-format",
    "stream-json",
    "--verbose",
    "--json-schema",
    JSON.stringify(input.schema),
    "--tools",
    "",
    "--mcp-config",
    input.mcpConfigPath,
    "--strict-mcp-config",
    "--settings",
    input.settingsPath,
    "--max-turns",
    String(THINK_MAX_TURNS),
    "--no-session-persistence",
    ...(input.model ? ["--model", input.model] : []),
  ];
}

export const DENY_ALL = { permissions: { deny: ["Bash", "Edit", "Write", "Read", "Glob", "Grep", "NotebookEdit", "WebFetch", "WebSearch", "Task", "mcp__*"] } };

export type ClaudeThinkDeps = { env?: NodeJS.ProcessEnv; start?: typeof startRun; tmpDir?: string; timeoutMs?: number };

/** The real engine: one new tool-less, session-less run per call. */
export function claudeThink(deps: ClaudeThinkDeps = {}): ThinkEngine {
  return async (call) => {
    const env = deps.env ?? process.env;
    const runId = randomUUID();
    const dir = path.join(deps.tmpDir ?? path.join(tmpdir(), "plania-deliberate"), runId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      const systemPromptPath = path.join(dir, "system.md");
      writeFileSync(systemPromptPath, call.system, { mode: 0o600 });
      const settingsPath = path.join(dir, "settings.json");
      writeFileSync(settingsPath, JSON.stringify(DENY_ALL), { mode: 0o600 });
      const mcpConfigPath = path.join(dir, "mcp.json");
      writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: {} }), { mode: 0o600 });
      const reader = new StreamReader(() => undefined);
      const run = await (deps.start ?? startRun)({
        runId,
        command: resolveClaudeBin(env),
        args: thinkArgs({ prompt: call.prompt, systemPromptPath, settingsPath, mcpConfigPath, schema: call.schema, model: env.PLANIA_DELIBERATE_MODEL?.trim() || null }),
        cwd: dir,
        env: runEnv(env),
        logPath: path.join(dir, "run.log"),
        timeoutMs: deps.timeoutMs ?? RUN_TIMEOUT_MS,
        graceMs: 5_000,
        motorDir: motorDirOf(env),
        budget: { turns: THINK_MAX_TURNS },
        onStdout: (chunk) => reader.feed(chunk),
      });
      const exit = await run.done;
      reader.end();
      const r = reader.result;
      if (exit.timedOut) throw new Error(`${call.label} timed out`);
      if (!r || r.isError) throw new Error(`${call.label} failed: ${r?.subtype ?? exit.code ?? "no result"}`);
      const tokens = r.hasModelUsage ? r.models.reduce((n, m) => n + totalOf(m), 0) : null;
      const output = r.structuredOutput !== undefined ? r.structuredOutput : JSON.parse(r.resultText ?? "null");
      return { output, tokens };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
