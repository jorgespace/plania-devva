// PLA-I78-13: Dependabot's security PRs can only go to the default branch (GitHub picks it), so under the integration
// model a fix merged into the published branch is missing from the integration branch. After each read, Plania opens
// one PR published → integration for every Dependabot PR merged into the published branch in the last 30 days that the
// integration branch does not have yet, and records it in Historial. The PR still needs the integration branch's
// required checks; Plania never pushes to a protected branch.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import type { EffectiveConfig } from "./config.js";
import type { GhApi } from "./github.js";
import type { DiscoveryGithub } from "./types.js";
import { caminoSay } from "./words.js";
import { addHistory } from "./store.js";

const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");
const isBot = (author: string | null | undefined, head: string) => author === "dependabot[bot]" || head.startsWith("dependabot/");

export async function bringBackSecurity(db: Db, p: Project, api: GhApi, g: Extract<DiscoveryGithub, { ok: true }>, cfg: Pick<EffectiveConfig, "model" | "branches">, now: Date): Promise<{ opened: number[] }> {
  const pub = cfg.branches.published;
  const integ = cfg.model === "integ" ? cfg.branches.integration : null;
  if (!integ || integ === pub) return { opened: [] };
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const merged = (g.pr_checks?.find((x) => x.base === pub)?.prs ?? []).filter((x) => x.merged_at && x.merged_at >= monthAgo && isBot(x.author, x.head));
  if (!merged.length) return { opened: [] };
  const done = (await readerOf(db).find("caminoHistory", { projectId: p.id })).filter((h) => (h.detail as { kind?: unknown } | null)?.kind === "security_back");
  const handled = new Set(done.flatMap((d) => ((d.detail as { sources?: number[] }).sources ?? []).map(Number)));
  const todo = merged.filter((x) => !handled.has(x.number));
  if (!todo.length) return { opened: [] };
  const R = `/repos/${enc(g.repo.full_name)}`;
  // Nothing to bring when the integration branch already has every commit of the published one.
  const cmp = await api.call("GET", `${R}/compare/${encodeURIComponent(integ)}...${encodeURIComponent(pub)}`).catch(() => null);
  const ahead = cmp && cmp.status === 200 ? (((await cmp.json()) as { ahead_by?: number }).ahead_by ?? null) : null;
  const w = caminoSay();
  const sources = todo.map((x) => x.number);
  if (ahead === 0) {
    await addHistory(db, p.id, { who: "plania", label: w.securityBackHad(sources, integ), dest: "github", detail: { kind: "security_back", sources } });
    return { opened: [] };
  }
  if (ahead === null) return { opened: [] };
  const owner = g.repo.full_name.split("/")[0]!;
  const open = await api.call("GET", `${R}/pulls?state=open&base=${encodeURIComponent(integ)}&head=${encodeURIComponent(`${owner}:${pub}`)}`).catch(() => null);
  const existing = open && open.status === 200 ? ((await open.json()) as { number: number; html_url: string }[])[0] : undefined;
  let pr = existing;
  if (!pr) {
    const r = await api.call("POST", `${R}/pulls`, { title: `chore: bring ${pub} into ${integ} (security fix ${sources.map((n) => `#${n}`).join(", ")})`, head: pub, base: integ, body: `Dependabot security fixes merged into ${pub}: ${sources.map((n) => `#${n}`).join(", ")}. Proposed by Plania so ${integ} has them too; it needs the required checks like any other PR.` }).catch(() => null);
    if (!r || r.status < 200 || r.status >= 300) return { opened: [] };
    pr = (await r.json()) as { number: number; html_url: string };
  }
  await addHistory(db, p.id, { who: "plania", label: w.securityBack(sources, pub, integ, pr.number), dest: "pr", undo: w.undoPr(pr.number), detail: { kind: "security_back", sources, pr: { number: pr.number, url: pr.html_url } } });
  return { opened: existing ? [] : [pr.number] };
}
