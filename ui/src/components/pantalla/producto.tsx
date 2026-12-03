// PLA-I3-17: Producto, the new screen's third place. Step 18 (the Producto map) replaces this one component and keeps
// its name and props: the route (/producto), the nav entry and the header around it are already in place. Until then it
// says honestly that there is nothing to show.
import { words } from "@/lib/i18n";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";

export const ProductoPlace = () => {
  const w = words(PANTALLA_WORDS);
  return (
    <section className="pan-group" aria-label={w.productoTitle} data-producto-place>
      <h1 className="pan-title">{w.productoTitle}</h1>
      <div className="cor-card pan-empty">
        <p className="cor-text">{w.productoEmpty}</p>
        <p className="pan-line muted">{w.productoLater}</p>
      </div>
    </section>
  );
};
