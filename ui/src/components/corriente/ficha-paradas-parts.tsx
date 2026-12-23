// PLA-I94-4: the small pieces every stop page shares: the doc link in its head and the one-line empty state.
// PLA-I106-3: no clamp any more: every text is written whole.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { words } from "@/lib/i18n";
import { FICHA_PARADAS_WORDS } from "@/lib/ficha-paradas-words";
import { stopOf } from "@/lib/ficha-paradas";
import { docName } from "@/lib/ficha-docs";
import type { PedidoStop } from "@/lib/api";
import type { FichaPageProps } from "./ficha-page";

export const say = () => words(FICHA_PARADAS_WORDS);

/** The link to a stop's doc, in the page head. */
export function docLink(props: Pick<FichaPageProps, "d" | "links">, stop: PedidoStop): ReactNode {
  const doc = stopOf(props.d, stop)?.doc;
  if (!doc) return null;
  return (
    <Link className="fi-btn" to={props.links.doc(doc.id)} data-control={`ficha-parada-doc-${stop}`}>
      {say().doc(docName(doc.title))} ›
    </Link>
  );
}

/** A page with nothing to show says so in one line. */
export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="fp-empty" data-parada-vacia>
    {children}
  </p>
);
