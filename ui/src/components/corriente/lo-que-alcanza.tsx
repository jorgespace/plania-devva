// PLA-I111-5: «Lo que alcanza» on a step's page, drawn only when the step's read carries the map's `alcance`
// (PLA-I111-4). Words and order live in lib/lo-que-alcanza.ts.
import { alcanceView, type Alcance } from "@/lib/lo-que-alcanza";

export const LoQueAlcanza = ({ alcance }: { alcance: Alcance | null | undefined }) => {
  const v = alcanceView(alcance);
  if (!v) return null;
  return (
    <section className="fs-card fs-alcance" aria-label={v.title} data-alcance={v.tiles.length}>
      <h3 className="fi-mono fs-h">{v.title}</h3>
      <p className="fs-muted fs-alcance-line">{v.line}</p>
      <ul className="fs-alcance-tiles">
        {v.tiles.map((t) => (
          <li key={t.name} className={`fs-alcance-tile ${t.state}`} title={t.tip} data-parte={t.state}>
            <b className="fs-alcance-name">{t.name}</b>
            <span className="fs-alcance-words">{t.words}</span>
          </li>
        ))}
      </ul>
    </section>
  );
};
