// PLA-I95-3: pnpm run-tools [days] — the built-in tools each role called in the run logs of the last days (default
// 30), and any its --tools list (ROLE_TOOLS) lacks; and the share of builder runs that stopped without an ending tool. Exit 1 when a role called a tool its list does not offer.
import { defaultRunLogDir } from "../src/lib/run-dirs.js";
import { builderEndings, toolsByRole } from "../src/runner/run-tools.js";

const days = Number(process.argv[2] ?? 30);
const rows = toolsByRole(defaultRunLogDir(process.env), new Date(Date.now() - days * 86_400_000));
for (const r of rows) console.log(`${r.role} (${r.runs} runs): ${Object.entries(r.called).map(([t, n]) => `${t} ${n}`).join(", ") || "none"}${r.missing.length ? `  MISSING: ${r.missing.join(", ")}` : ""}`);
const missing = rows.filter((r) => r.missing.length);
// PLA-I95-5: builder runs that ended successfully with none of finish, ask, handoff or deliver_stage.
const endings = builderEndings(defaultRunLogDir(process.env), new Date(Date.now() - days * 86_400_000));
console.log(`\nBuilder runs ending with no finish, ask, handoff or deliver_stage: ${endings.noEnding} of ${endings.successful} successful (${(endings.share * 100).toFixed(1)}%).`);
console.log(missing.length ? `\n${missing.length} role(s) called a tool their list lacks.` : `\nNo role called a built-in tool its list lacks (${days} days).`);
process.exit(missing.length ? 1 : 0);
