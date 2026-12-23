// PLA-I2-7: run isolation is on for a new install and unchanged for an existing one. PLA-I95-2: an existing install
// with it unset is told so by the machine check (pnpm machine:check, /machine/falta) and /machine/limites, and "bare"
// is gone: the CLI's --bare skips hooks (Plania's guards) and never reads the subscription sign-in.
//
// The runner reads PLANIA_RUN_ISOLATION (isolationOf): "project" loads no user-level Claude settings,
// skills or CLAUDE.md of the account the server runs as. That limits what a run picks up from the account; it is not
// a barrier: a run still reads any file its user can.
//
// A new install is one whose settings file did not exist yet: the install command (src/db/install.ts writeSettings)
// writes these values only when it creates .env, so the owner's existing install keeps today's behaviour unless the owner
// sets the variable. First start (PLA-I2-2), if it ever writes a new settings file of its own, calls
// newInstallSettings() for the same values. To turn isolation off on a new install: PLANIA_RUN_ISOLATION=off.

// PLA-I98-3: they live in src/lib/install-settings.ts, below the runner, so src/db need not import it.
export { NEW_INSTALL_ISOLATION, newInstallSettings } from "../lib/install-settings.js";

/** PLANIA_RUN_ISOLATION as the runner reads it: "project", or null (unset, "off", or anything else). */
export const isolationOf = (env: NodeJS.ProcessEnv): "project" | null => (env.PLANIA_RUN_ISOLATION?.trim().toLowerCase() === "project" ? "project" : null);

/**
 * PLA-I95-2: PLANIA_RUN_MEMORY=off starts runs with Claude Code's auto-memory off (CLAUDE_CODE_DISABLE_AUTO_MEMORY=1).
 * Off by default (memory stays on) until the notes runs wrote are carried by the kit instead.
 */
export const autoMemoryOff = (env: NodeJS.ProcessEnv): boolean => env.PLANIA_RUN_MEMORY?.trim().toLowerCase() === "off";
