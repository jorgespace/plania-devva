// PLA-I105-1: what must be cleaned when a run ends, registered by whoever owns it (the server's start registers the
// builder's look copies). The runner calls them and knows none of them, so it imports nothing from src/captures.
import type { Db } from "../db/client.js";

type RunEnd = (db: Db, sessions: string[]) => Promise<unknown>;
const hooks: RunEnd[] = [];

export function onRunEnd(fn: RunEnd): void {
  if (!hooks.includes(fn)) hooks.push(fn);
}

export async function runEnded(db: Db, sessions: string[]): Promise<void> {
  for (const fn of hooks) await fn(db, sessions).catch(() => undefined);
}
