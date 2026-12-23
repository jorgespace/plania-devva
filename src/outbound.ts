// PLA-I2-7: everything that leaves the machine, in one list. The page of limits (/machine/limites) is generated
// from it: each entry has a plain sentence in OUTBOUND_WORDS (ui/src/lib/limites.ts), and
// test/i2-7-limits.test.ts fails when an entry has none, or when the file named in `code` is gone.
// Adding a new call to the outside means adding an entry here first.

export type OutboundId =
  | "claude"
  | "github-read"
  | "github-merge"
  | "vercel-read"
  | "push"
  | "qa-browser"
  | "connections"
  | "agent-wake"
  | "tailscale"
  | "scanner-download"
  | "light-sync";

export type Outbound = {
  id: OutboundId;
  /** Where it goes (a host or a service), for the reader who wants to check. */
  to: string;
  /** When it is used, in English, for code readers. The screen uses OUTBOUND_WORDS. */
  when: string;
  /** The file that makes the call. */
  code: string;
  /** Off unless the owner sets something up (a token, keys, a URL, a program). */
  optional: boolean;
};

export const OUTBOUND: readonly Outbound[] = [
  { id: "claude", to: "Anthropic, through the claude program", when: "every run, the morning brief and the machine check", code: "src/runner/runner.ts", optional: false },
  { id: "github-read", to: "api.github.com", when: "the poller reads pull requests, checks and branches of projects with a repo", code: "src/jobs/github.ts", optional: true },
  { id: "github-merge", to: "GitHub, through gh", when: "the owner clicks Aceptar or Lanzar: gh opens and merges the pull request", code: "src/mcp/release-ship.ts", optional: true },
  { id: "vercel-read", to: "api.vercel.com", when: "the poller reads deployments of projects with a Vercel project and key (Despliegue's, or settings.vercel and its env var)", code: "src/jobs/vercel.ts", optional: true },
  { id: "push", to: "the phone's push service (Apple, Google or Mozilla)", when: "a notice to phones that turned on notices, with VAPID keys set", code: "src/push.ts", optional: true },
  { id: "qa-browser", to: "the npm registry and Playwright's download site", when: "the first QA walk-through downloads the browser tools (npx @playwright/mcp)", code: "src/runner/runner.ts", optional: true },
  { id: "connections", to: "each tool the owner connected to a seat: the npm or PyPI registry that serves it, and its own service (GitHub, Neon, Sentry, Context7)", when: "a run of a seat with connections (Conexiones) starts its tools and uses them", code: "src/runner/conexiones.ts", optional: true },
  { id: "agent-wake", to: "the wake URL of an agent with the http adapter", when: "Plania wakes that agent with the ticket's key", code: "src/adapters/spawn.ts", optional: true },
  { id: "tailscale", to: "the owner's tailnet, through tailscale serve", when: "a test copy is opened on the phone", code: "src/captures/vivo.ts", optional: true },
  { id: "scanner-download", to: "github.com (gitleaks releases)", when: "the diff scanner downloads its pinned tool once, checked by hash", code: "src/lib/scan/gitleaks.ts", optional: true },
  // Plania Light: off unless a Light address and secret are set (⋯ → Plania Light, or PLANIA_LIGHT_URL and
  // PLANIA_LIGHT_SECRET in .env). Only what src/lib/light-contract.ts
  // lists goes out, cleaned and scanned first (src/light/); nothing comes in but the ideas, answers and comments the
  // owner left there.
  { id: "light-sync", to: "the owner's Plania Light (the address on the Plania Light page, or PLANIA_LIGHT_URL)", when: "15 s after the plan changes, plus a heartbeat every 30 s while Plania works and 15, 30, then 60 minutes apart while idle: a snapshot of the projects and the photos of what waits on the owner, signed; and every 30 s, whether the owner answered something there", code: "src/jobs/light-sync.ts", optional: true },
];
