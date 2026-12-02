// Usage: pnpm tsx --env-file=.env scripts/seed-org.ts
//
// PLA-I21 org chart, cut to the real roles in PLA-I30-1. Roles and bot labels only: the human row is
// «CEO», never a person's name. Idempotent. First the retired rows go (their tickets, runs and sessions
// move to `into` when it is set). A row that already exists keeps its name, title, role, capabilities,
// note and wake_url (the chart is editable). PLA-I32-2: then
// every project gets its team (PO, Research, Artist, Taller with project_id and role_template), and the
// shared research, artist and taller rows are retired (status retired; runs and history stay). reports_to is filled only while it is still empty, so a re-parent sticks and a link to a retired row
// is repaired. Adapter fields are filled while they are still the default (adapter none, empty config,
// no cadence) or a dead http row (no wake_url, no config). Safe to run again. Config values are env var names.
import { pathToFileURL } from "node:url";
import { closeStore, withDb, type Db } from "../src/db/client.js";
import type { AdapterConfig, AdapterName, Agent } from "../src/db/schema.js";
import { COMPANY } from "../src/runner/limits.js";
import { RUNNER_CONFIG, ensureTeam, teamSlug, untouchedAdapter, type TeamTemplate } from "../src/runner/team.js";
import { storeOf, readerOf } from "../src/store/port.js";
import type { NewRow, UnitOfWork } from "../src/store/types.js";

export type OrgRow = {
  slug: string;
  name: string;
  role: string;
  title: string;
  kind: "bot" | "coder" | "human";
  reportsTo: string | null;
  capabilities: string[];
  note?: string;
  adapter: AdapterName;
  adapterConfig: AdapterConfig;
  heartbeatMinutes: number | null;
};

// PLA-I30-1 cut the roster to the real roles; PLA-I32-2 gives every project its own team. The company
// rows are the CEO seat (human, no bot) and Asistente (chief of staff, no project, a runner role). Each
// project's team (PO, Research, Artist, Taller) comes from the role templates in src/runner/team.ts.
// Cadence stays null: the pilot turns heartbeats on per agent, never this seed.
const claude: Pick<OrgRow, "adapter" | "adapterConfig" | "heartbeatMinutes"> = {
  adapter: "claude_code",
  adapterConfig: { command_env: "CLAUDE_CODE_BIN", args_env: "CLAUDE_CODE_ARGS" },
  heartbeatMinutes: null,
};

export const ORG: OrgRow[] = [
  { slug: "ceo", name: "CEO", role: "human", title: "CEO", kind: "human", reportsTo: null, capabilities: [], adapter: "none", adapterConfig: {}, heartbeatMinutes: null },
  { slug: "asistente", name: "Asistente", role: "chief-of-staff", title: "Chief of Staff", kind: "bot", reportsTo: "ceo", capabilities: ["staff"], ...claude },
];

// PLA-I32-2: the shared services give way to one per project. They stay as retired rows, so their runs
// and history keep their agent; their open tickets move to the same role in the ticket's project.
export const SHARED_RETIRED = ["research", "artist", "taller"] as const;

// Rows that leave the roster. `into` takes the retired row's tickets, runs and sessions first
// (claude-code folds into taller; cursor's tickets go to taller too). `role` guards the slug, so the
// COO «plania» goes and nothing else named plania does.
export const RETIRED: { slug: string; role?: string; into?: string }[] = [
  { slug: "cursor", into: "taller" },
  { slug: "claude-code", into: "taller" },
  { slug: "coach" },
  { slug: "plania", role: "coo" },
];

const bySlug = (db: Db, slug: string): Promise<Agent | undefined> => readerOf(db).get("agents", { slug });

// The roster belongs to no project: its writes go to the store under the company's empty id.
const rosterWrite = <T>(db: Db, fn: (uow: UnitOfWork) => Promise<T>): Promise<T> => storeOf(db).write(COMPANY, {}, fn);

export async function retireOrg(db: Db): Promise<{ removed: string[] }> {
  const removed: string[] = [];
  for (const r of RETIRED) {
    const row = await bySlug(db, r.slug);
    if (!row || (r.role && row.role !== r.role)) continue;
    const heir = r.into ? await bySlug(db, r.into) : undefined;
    // One store write: the hand-over and the removal commit together, serialized with every other write.
    await rosterWrite(db, async (uow) => {
      if (heir) {
        await uow.update("tasks", { ownerAgent: row.id }, { ownerAgent: heir.id });
        await uow.update("heartbeatRuns", { agentId: row.id }, { agentId: heir.id });
        await uow.update("agentRuns", { agentId: row.id }, { agentId: heir.id });
        // A session is per agent and project: the heir keeps its own where both have one.
        const taken = (await uow.find("agentSessions", { agentId: heir.id })).map((m) => m.projectId);
        if (taken.length) await uow.delete("agentSessions", { agentId: row.id, projectId: taken });
        // The agent is part of a session's key, and a store may not change a key in place: each session moves
        // to the heir as a delete and an insert of the same row.
        for (const session of await uow.delete("agentSessions", { agentId: row.id })) {
          await uow.insert("agentSessions", { ...session, agentId: heir.id });
        }
      }
      // What the foreign keys did when the row went (Postgres would do it on its own, out of the write set):
      // tickets lose their owner, reports lose their manager, the row's own runs and sessions go with it.
      await uow.update("tasks", { ownerAgent: row.id }, { ownerAgent: null });
      await uow.update("agents", { reportsTo: row.id }, { reportsTo: null });
      await uow.delete("heartbeatRuns", { agentId: row.id });
      await uow.delete("agentRuns", { agentId: row.id });
      await uow.delete("agentSessions", { agentId: row.id });
      // PLA-I75: its connections and connection requests cascade with it.
      await uow.delete("agentConnections", { agentId: row.id });
      await uow.delete("connectionRequests", { agentId: row.id });
      await uow.delete("agents", { id: row.id });
    });
    removed.push(r.slug);
  }
  return { removed };
}

const TERMINAL = ["Merged", "Released", "Done", "Won't do"];

// The shared research, artist and taller rows: retired (runs, sessions and history stay on them), out of the
// runner (adapter none, no cadence), and their open tickets handed to the same role in each ticket's project.
async function retireShared(db: Db): Promise<string[]> {
  const retired: string[] = [];
  for (const slug of SHARED_RETIRED) {
    const row = await bySlug(db, slug);
    if (!row || row.projectId || row.status === "retired") continue;
    const r = readerOf(db);
    const owned = (await r.find("tasks", { ownerAgent: row.id })).filter((t) => !TERMINAL.includes(t.status));
    // Each ticket's project slug names the heir (every task has a project, so the join dropped none).
    const slugOf = new Map((await r.find("projects", { id: [...new Set(owned.map((t) => t.projectId))] })).map((p) => [p.id, p.slug]));
    for (const t of owned) {
      const heir = await bySlug(db, teamSlug(slug as TeamTemplate, slugOf.get(t.projectId)!));
      await rosterWrite(db, (uow) => uow.update("tasks", { id: t.id }, { ownerAgent: heir?.id ?? null }));
    }
    await rosterWrite(db, (uow) =>
      uow.update("agents", { id: row.id }, { status: "retired", adapter: "none", heartbeatMinutes: null, reportsTo: null, updatedAt: uow.now }),
    );
    retired.push(slug);
  }
  return retired;
}

export async function seedOrg(db: Db): Promise<{ inserted: string[]; removed: string[]; retired: string[] }> {
  const inserted: string[] = [];
  const { removed } = await retireOrg(db);
  for (const row of ORG) {
    const values: NewRow<"agents"> = {
      slug: row.slug,
      name: row.name,
      role: row.role,
      title: row.title,
      kind: row.kind,
      capabilities: row.capabilities,
      note: row.note ?? "",
      status: "idle",
      adapter: row.adapter,
      adapterConfig: row.adapterConfig,
      heartbeatMinutes: row.heartbeatMinutes,
      roleTemplate: row.slug === "asistente" ? "asistente" : null,
    };
    // Inserted only when the slug is free; a row that exists is left as it is here.
    const created = await rosterWrite(db, async (uow) => ((await uow.get("agents", { slug: row.slug })) ? undefined : uow.insert("agents", values)));
    if (created) {
      inserted.push(created.slug);
      continue;
    }
    const existing = await bySlug(db, row.slug);
    if (!existing) continue;
    if (row.slug === "asistente" && !existing.roleTemplate) {
      await rosterWrite(db, (uow) => uow.update("agents", { id: existing.id }, { roleTemplate: "asistente", projectId: null, updatedAt: uow.now }));
    }
    const config = existing.adapterConfig ?? {};
    const empty = existing.heartbeatMinutes == null && Object.keys(config).length === 0;
    const untouched = empty && (existing.adapter === "none" || (existing.adapter === "http" && !existing.wakeUrl));
    if (!untouched) continue;
    if (row.adapter === "none" && row.heartbeatMinutes == null) continue;
    await rosterWrite(db, (uow) =>
      uow.update("agents", { id: existing.id }, { adapter: row.adapter, adapterConfig: row.adapterConfig, heartbeatMinutes: row.heartbeatMinutes, updatedAt: uow.now }),
    );
  }
  for (const row of ORG) {
    if (!row.reportsTo) continue;
    const self = await bySlug(db, row.slug);
    const parent = await bySlug(db, row.reportsTo);
    if (!self || !parent || self.reportsTo) continue;
    await rosterWrite(db, (uow) => uow.update("agents", { id: self.id }, { reportsTo: parent.id, updatedAt: uow.now }));
  }

  // Every product owner joins the runner while its adapter is still the default, with or without a project row.
  for (const a of await readerOf(db).find("agents", { role: "product-owner" })) {
    if (!untouchedAdapter(a)) continue;
    await rosterWrite(db, (uow) => uow.update("agents", { id: a.id }, { adapter: RUNNER_CONFIG.adapter, adapterConfig: RUNNER_CONFIG.adapterConfig, updatedAt: uow.now }));
  }
  // Every project gets its four; a PO that existed already is reused. (PLA-I2-3: the first install's one-time PO renames are gone.)
  for (const p of await readerOf(db).find("projects", {}, { orderBy: [{ column: "slug" }] })) {
    const { created } = await ensureTeam(db, { id: p.id, slug: p.slug, title: p.title });
    inserted.push(...created);
  }
  const retired = await retireShared(db);
  return { inserted, removed, retired };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await withDb(async (db) => {
    const { inserted, removed, retired } = await seedOrg(db);
    if (removed.length) console.log(`removed ${removed.join(", ")}`);
    if (retired.length) console.log(`retired ${retired.join(", ")}`);
    console.log(inserted.length ? `inserted ${inserted.join(", ")}` : "org already present");
  });
  await closeStore();
}
