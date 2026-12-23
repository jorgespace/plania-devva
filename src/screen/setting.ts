// PLA-I86-11: the switch between the owner's two screens. PLA-373 made «nueva» the only screen and took the switch off
// the screen; the value stays because auto-accept reads it (src/api/auto-accept.ts). PLA-374: unset means «nueva»; a
// stored "compania" still reads as itself. It lives on owner_profile (one row, id 1) because it is about the owner's
// screen, not one project. Only the owner's screen writes it (src/api/screen.ts refuses a Bearer); no MCP tool reads or
// writes it. Written like setOwnerName (src/owner.ts): outside writeTx, which takes one project.
import type { Q } from "../mcp/tx.js";
import { writeVia } from "../runner/limits.js";
import { readerOf } from "../store/port.js";

export const SCREENS = ["compania", "nueva"] as const;
export type Screen = (typeof SCREENS)[number];
// PLA-374: the screen has no switch since PLA-373, so an unset value is the one screen there is.
export const SCREEN_DEFAULT: Screen = "nueva";

export const isScreen = (v: unknown): v is Screen => (SCREENS as readonly unknown[]).includes(v);

/** The stored choice; anything unset or unknown is «nueva» (PLA-374). */
export async function readScreen(db: Q): Promise<Screen> {
  const row = await readerOf(db).get("ownerProfile", { id: 1 });
  return isScreen(row?.screen) ? row.screen : SCREEN_DEFAULT;
}

/** The owner's switch: an upsert of the singleton row that sets only the screen, never the owner's name. */
export async function setScreen(db: Q, screen: Screen): Promise<Screen> {
  await writeVia(db, async (uow) => {
    if (await uow.get("ownerProfile", { id: 1 })) await uow.update("ownerProfile", { id: 1 }, { screen, updatedAt: uow.now });
    else await uow.insert("ownerProfile", { id: 1, screen, updatedAt: uow.now });
  });
  return readScreen(db);
}
