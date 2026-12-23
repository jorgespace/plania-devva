// PLA-I108-9: an install that would change nothing is skipped. The install step always ran (35 to 99 seconds each time)
// in the QA lane and at the close, though the lockfile had not changed since the folder's last install; only El
// Probador's copies had the skip (src/captures/prueba.ts). A folder's last install is marked inside its node_modules
// with the hash of the install command and the lockfile; the same hash means the modules are the ones the lockfile asks
// for. A folder with no lockfile is never skipped (nothing says what its modules should be).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { installScripts } from "../lib/clone-modules.js";

const LOCKS = ["pnpm-lock.yaml", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock", "bun.lockb"];
const MARK = path.join("node_modules", ".plania-install");

/** The lockfile's default install command, for a folder whose verify list names none. */
export function defaultInstall(dir: string): string | null {
  if (existsSync(path.join(dir, "pnpm-lock.yaml"))) return "pnpm install --frozen-lockfile";
  if (existsSync(path.join(dir, "package-lock.json")) || existsSync(path.join(dir, "npm-shrinkwrap.json"))) return "npm ci";
  if (existsSync(path.join(dir, "yarn.lock"))) return "yarn install --frozen-lockfile";
  return null;
}

/** The hash of this folder's lockfile and the install command, or null when it has no lockfile. */
export function lockHash(dir: string, command: string): string | null {
  const lock = LOCKS.find((f) => existsSync(path.join(dir, f)));
  if (!lock) return null;
  try {
    const h = createHash("sha256").update(command.trim()).update("\0").update(lock).update("\0").update(readFileSync(path.join(dir, lock)));
    // PLA-381: the app's install scripts count too: a folder marked before they ran on a clone installs again.
    const scripts = installScripts(dir);
    if (scripts.length) h.update("\0").update(JSON.stringify(scripts));
    return h.digest("hex");
  } catch {
    return null;
  }
}

/** Whether the folder's modules are the ones this lockfile and command installed last: the install can be skipped. */
export function installFresh(dir: string, command: string): boolean {
  const hash = lockHash(dir, command);
  if (!hash) return false;
  try {
    return existsSync(path.join(dir, MARK)) && readFileSync(path.join(dir, MARK), "utf8").trim() === hash;
  } catch {
    return false;
  }
}

/** Marks the folder's modules as installed for its lockfile (after an install or a clone that ended well). */
export function markInstalled(dir: string, command: string): void {
  const hash = lockHash(dir, command);
  if (!hash) return;
  try {
    mkdirSync(path.join(dir, "node_modules"), { recursive: true });
    writeFileSync(path.join(dir, MARK), hash);
  } catch {
    // a folder that cannot be written just installs again next time
  }
}
