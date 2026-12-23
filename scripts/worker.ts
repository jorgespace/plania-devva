// PLA-I60-8 (T8): a runner worker on another machine. It needs no database: the Plania server admits its runs.
//   PLANIA_SERVER_URL=https://plania.local:8443 PLANIA_WORKER_ID=mini:main PLANIA_WORKER_TOKEN=plw_… \
//   PLANIA_WORKER_REPOS=tienda=/Users/me/code/tienda pnpm worker
// Optional: PLANIA_WORKER_MAX_RUNS (default 2), PLANIA_WORKTREES_ROOT (default ~/plania-worktrees), CLAUDE_CODE_BIN.
// The server needs PLANIA_REMOTE_MCP_URL (its LAN MCP address) and the token from `pnpm worker:token`.
import { homedir } from "node:os";
import path from "node:path";
import { RemoteWorker, parseRepos } from "../src/runner/remote-worker.js";
import { secureUrl } from "../src/runner/remote.js";

const need = (name: string): string => {
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`${name} is not set`);
    process.exit(2);
  }
  return v;
};
const server = need("PLANIA_SERVER_URL");
// The worker token and each run's own token travel with every call: only over https (plain http to this machine only).
if (!secureUrl(server)) {
  console.error("PLANIA_SERVER_URL must be https (plain http only to localhost)");
  process.exit(2);
}
const worker = new RemoteWorker({
  server,
  token: need("PLANIA_WORKER_TOKEN"),
  id: need("PLANIA_WORKER_ID"),
  repos: parseRepos(need("PLANIA_WORKER_REPOS")),
  capacity: Math.max(1, Number(process.env.PLANIA_WORKER_MAX_RUNS ?? 2) || 2),
  root: path.resolve(process.env.PLANIA_WORKTREES_ROOT?.trim() || path.join(homedir(), "plania-worktrees")),
});
const quit = () => {
  console.log("[worker] stopping: no new runs; live runs finish on their own");
  worker.stop();
};
process.on("SIGINT", quit);
process.on("SIGTERM", quit);
await worker.run();
await worker.waitForAll();
