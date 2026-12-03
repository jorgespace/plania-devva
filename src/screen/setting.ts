// PLA-I3-17: the one switch between the owner's two screens. "compania" (the default, and what an unset value means)
// keeps every Compañía page and the nav exactly as before; "nueva" makes Pedir, Te toca and Producto the home, with
// Compañía one click away. It lives on owner_profile (one row, id 1) because it is about the owner's screen, not one
// project: project settings (settings-registry.ts) are per project, and the runner's row is the company's knobs.
// Only the owner's screen writes it (src/api/screen.ts refuses a Bearer); no MCP tool reads or writes it.
import type { Q } from "../mcp/tx.js";
import { writeVia } from "../runner/limits.js";
import { readerOf } from "../store/port.js";

export const SCREENS = ["compania", "nueva"] as const;
export type Screen = (typeof SCREENS)[number];
export const SCREEN_DEFAULT: Screen = "compania";

export const isScreen = (v: unknown): v is Screen => (SCREENS as readonly unknown[]).includes(v);

/** The stored choice; anything unset or unknown is Compañía. */
export async function readScreen(db: Q): Promise<Screen> {
  const row = await readerOf(db).get("ownerProfile", { id: 1 });
  return isScreen(row?.screen) ? row.screen : SCREEN_DEFAULT;
}

/** The owner's switch: a company write on the singleton row (made here when the store has none yet). */
export async function setScreen(db: Q, screen: Screen): Promise<Screen> {
  await writeVia(db, async (uow) => {
    if (await uow.get("ownerProfile", { id: 1 })) await uow.update("ownerProfile", { id: 1 }, { screen, updatedAt: uow.now });
    else await uow.insert("ownerProfile", { id: 1, screen, updatedAt: uow.now });
  });
  return readScreen(db);
}
