// PLA-I106-2: a text an agent wrote, drawn in the ficha with its addresses as named links («PR #345 ↗»,
// «example.test ↗»): the raw address is never on screen (lib/ficha-texto.ts linkParts).
import { linkParts } from "@/lib/ficha-texto";

export const Enlazado = ({ text }: { text: string }) => (
  <>
    {linkParts(text).map((x, i) =>
      x.href ? (
        <a key={i} className="cor-inline fi-link" href={x.href} target="_blank" rel="noreferrer" data-enlace={x.pr !== null ? "pr" : "sitio"}>
          {x.text}
        </a>
      ) : (
        x.text
      ),
    )}
  </>
);
