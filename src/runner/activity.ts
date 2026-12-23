// PLA-I88-8: what a live run is doing now, read from its own stream (the tool calls the runner already sees), so the
// building card can say «Corriendo las pruebas» instead of only «Taller trabaja «…»». Nothing is asked of the agent and
// nothing is written to the database: the runner works inside the server process, so the latest activity of each live
// run is kept here, by run id. A run another process works shows no activity, and the card keeps its usual line.
// The stage stays «Construyendo»: this is a sub-state of it (src/api/etapa.ts).

export type Doing = "writing" | "tests" | "pr";
export type RunActivity = { doing: Doing; attempt: number };

// The commands that run a project's tests, in the shapes agents type them. The project's own checks count too.
const TEST_COMMAND =
  /(^|[\s;&|(])((pnpm|npm|yarn|bun)( run)? (test|vitest|jest|e2e|test:[\w:-]+)\b|npx (jest|vitest|playwright test|mocha)\b|(jest|vitest|pytest|mocha|rspec|phpunit)\b|node (--[\w-]+ \S+ )*--test\b|go test\b|cargo test\b|python -m (pytest|unittest)\b|bundle exec rspec\b|mix test\b|dotnet test\b|gradlew? test\b|mvn test\b|playwright test\b)/;
const PR_COMMAND = /(^|[\s;&|(])gh pr create\b/;
const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
// Tools that only look around: they do not change what the run is doing.
const LOOK_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "TodoWrite", "TodoRead", "ToolSearch", "WebFetch", "WebSearch"]);

// PLA-363: a build is told its checks on its initiative's own test database (src/runner/test-db.ts); the project's list
// names the shared one.
const sharedDb = (cmd: string) => cmd.replace(/(postgres(?:ql)?:\/\/[^\s"';&|?]+)_[0-9a-f]{8}(?![A-Za-z0-9_])/g, "$1");

/** What one tool call is: an activity, null (something else: the card keeps its usual line), or "same" (a look
 *  around that leaves the current activity as it is). */
export function classifyTool(name: string, input: Record<string, unknown>, testCommands: readonly string[] = []): Doing | null | "same" {
  if (WRITE_TOOLS.has(name)) return "writing";
  if (LOOK_TOOLS.has(name)) return "same";
  if (name === "Bash") {
    const cmd = typeof input.command === "string" ? input.command : "";
    if (PR_COMMAND.test(cmd)) return "pr";
    if (TEST_COMMAND.test(cmd) || testCommands.some((c) => !!c.trim() && (cmd.includes(c.trim()) || sharedDb(cmd).includes(c.trim())))) return "tests";
    return null;
  }
  if (/^mcp__.*__open_pr$/.test(name)) return "pr";
  return null;
}

/** Follows one run's tool calls: the activity now, and how many times it started the tests. */
export class ActivityTracker {
  private now: RunActivity | null = null;
  private testRuns = 0;
  // The call the current tests or PR activity is waiting on: its result ends it.
  private pending: string | null = null;

  // testCommands: the project's own checks (settings.qa.verify), which count as running the tests.
  constructor(private readonly testCommands: readonly string[] = []) {}

  get current(): RunActivity | null {
    return this.now;
  }

  /** A tool call of the run's own (not a subagent's). Returns true when the activity changed. */
  call(id: string | null, name: string, input: Record<string, unknown>): boolean {
    const kind = classifyTool(name, input, this.testCommands);
    if (kind === "same") return false;
    const before = this.key();
    if (kind === "tests") this.testRuns++;
    this.now = kind ? { doing: kind, attempt: kind === "tests" ? this.testRuns : 1 } : null;
    this.pending = kind === "tests" || kind === "pr" ? id : null;
    return this.key() !== before;
  }

  /** A tool result: the tests or the PR it waited on are over, so the run is doing something else. */
  result(id: string): boolean {
    if (!this.pending || id !== this.pending) return false;
    this.pending = null;
    this.now = null;
    return true;
  }

  private key(): string {
    return this.now ? `${this.now.doing}:${this.now.attempt}` : "";
  }
}

const live = new Map<string, RunActivity>();

export function setRunActivity(runId: string, a: RunActivity | null): void {
  if (a) live.set(runId, a);
  else live.delete(runId);
}

export const runActivity = (runId: string): RunActivity | null => live.get(runId) ?? null;
