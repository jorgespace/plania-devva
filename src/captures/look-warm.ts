// PLA-I108-10: two small parts of the warm look copy, kept apart from look.ts so they are tested on their own.
//
//   migrationsMark(wt)        what the worktree's migration files are now (a hash); a copy's database remembers the
//                             mark it has seen, and a different one means a step added or changed a migration.
//   slotWithin(queue, ms)     a heavy slot, waited for at most ms. A look's first start used to wait for the slot
//                             with no limit, so it sat behind a whole checks run (minutes) while the builder's run
//                             burned its own clock. null: no slot in time; the caller says so in plain words.
import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { HeavyQueue } from "../runner/heavy.js";

// Where projects keep their migrations (the folders the migration-number rule reads, src/mcp/sequences.ts).
const MIGRATION_DIRS = ["drizzle/migrations", "drizzle", "migrations", "db/migrations", "src/db/migrations", "supabase/migrations", "prisma/migrations"];

/** The migration files of a checkout, as one hash of their names and sizes (two levels: a folder per migration
 * counts with its files). The same files give the same mark; a new or edited migration gives another. */
export function migrationsMark(wt: string): string {
  const h = createHash("sha256");
  const walk = (dir: string, depth: number): void => {
    let names: string[];
    try {
      names = readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    } catch {
      return;
    }
    for (const n of names) {
      const file = path.join(dir, n);
      try {
        const st = statSync(file);
        if (st.isDirectory()) {
          if (depth < 2) walk(file, depth + 1);
        } else h.update(`${path.relative(wt, file)}\0${st.size}\0${Math.round(st.mtimeMs)}\n`);
      } catch {
        // gone between the listing and the read
      }
    }
  };
  for (const d of MIGRATION_DIRS) walk(path.join(wt, d), 0);
  return h.digest("hex").slice(0, 16);
}

/** One heavy slot of the queue, waited for at most ms. Returns its release, or null when none came in time; a slot
 * that comes later is given straight back, so nothing is left held. */
export async function slotWithin(queue: HeavyQueue, ms: number): Promise<(() => void) | null> {
  let late = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const taking = queue.acquire().then((release) => {
    if (late) release();
    return release;
  });
  taking.catch(() => undefined);
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, ms));
  });
  const got = await Promise.race([taking, timeout]);
  clearTimeout(timer);
  if (!got) late = true;
  return got;
}
