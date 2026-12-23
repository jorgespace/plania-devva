// PLA-I117-5: the «Ahora» bar drawn as the Resumen's center card. There the deck under it (ficha-mesa-baraja.tsx)
// shows what the PO decided, so Lista's card leaves out its own folded list of decisions.
import { createContext } from "react";

export const EnMesa = createContext(false);

/** PLA-I117 (the owner: «update EVERYTHING an idea opens»): true inside an idea's page (the canvas design). What it opens
 *  outside the page, in a portal (Acciones, the frame viewers), reads it to wear the same design (.fh-pop). */
export const EnHoja = createContext(false);
