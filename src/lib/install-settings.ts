// PLA-I2-7: the settings a new install starts with. PLA-I98-3: moved here from src/runner/isolation.ts so the install
// command (src/db/install.ts, the bottom layer) no longer imports the runner; the runner re-exports them.

export const NEW_INSTALL_ISOLATION = "project";

/** The settings a new install starts with, as .env keys and values. */
export const newInstallSettings = (): Record<string, string> => ({ PLANIA_RUN_ISOLATION: NEW_INSTALL_ISOLATION });
