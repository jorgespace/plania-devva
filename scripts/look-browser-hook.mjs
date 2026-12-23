#!/usr/bin/env node
// PLA-I105-2: a builder's browser walks its own copy only. Claude Code calls this before every tool call of the
// built-in browser server (PreToolUse, matcher ^mcp__browser__). A call that names a URL may open only this machine
// (localhost, 127.0.0.1, [::1], any port: the copy Plania started for the run's look); anything else is refused
// (exit 2). Calls without a URL (click, type, snapshot, screenshot) pass.
// Usage: node look-browser-hook.mjs     stdin: the hook's JSON ({tool_name, tool_input})
const refuse = (why) => {
  process.stderr.write(`Plania: ${why}\n`);
  process.exit(2);
};

export const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"];
/** null when the URL may be opened, else why not. */
export function urlProblem(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  if (/^about:blank$/i.test(url.trim())) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return "the address could not be read";
  }
  if (!/^https?:$/.test(u.protocol)) return `${u.protocol} addresses are not allowed`;
  if (!LOCAL_HOSTS.includes(u.hostname)) return `${u.hostname} is not your copy`;
  return null;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    let call;
    try {
      call = JSON.parse(input);
    } catch {
      refuse("the tool call could not be read.");
    }
    if (!String(call.tool_name ?? "").startsWith("mcp__browser__")) process.exit(0);
    const args = call.tool_input && typeof call.tool_input === "object" ? call.tool_input : {};
    const why = urlProblem(args.url);
    if (why) refuse(`this browser opens only the copy of your own worktree (the base_url the look tool answers, on localhost): ${why}.`);
    process.exit(0);
  });
}
