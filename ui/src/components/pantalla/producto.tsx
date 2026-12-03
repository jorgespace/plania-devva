// PLA-I3-18: Producto, the new screen's third place: the map of the owner's product (docs/screen.md "Producto"). One
// tile per part, read from GET /api/screen/producto (derived on the server from scenario results; nothing here writes).
// Search runs in the page over what was read (lib/producto matchPart). Opening a tile shows only what is red or amber
// and this week's changes, with «Copia de prueba» opened the way Máquinas opens it (its own address, or the door where
// it is turned on). Words and rules: @/lib/producto.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api, screenApi } from "@/lib/api";
import { linkTo } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { copiaLink, mapView, partDetail, type PartFacts } from "@/lib/producto";
import { PRODUCTO_WORDS } from "@/lib/producto-words";
import { Btn, Label } from "@/components/corriente/parts";

export const PRODUCTO_QUERY = ["screen", "producto"] as const;

const CopiaDePrueba = ({ slug }: { slug: string }) => {
  const q = useQuery({ queryKey: ["maquinas", slug, "copias"], queryFn: () => api.copias(slug), staleTime: 10_000 });
  const link = copiaLink(q.data, linkTo({ slug, tab: "maquinas" }));
  if (q.isLoading) return null;
  if (!link.href) return <p className="pan-line muted">{link.label}</p>;
  return link.external ? (
    <a className="cor-btn secondary" href={link.href} target="_blank" rel="noreferrer" data-control="copia-de-prueba">
      {link.label} ↗
    </a>
  ) : (
    <Link className="cor-btn secondary" to={link.href} data-control="copia-de-prueba">
      {link.label}
    </Link>
  );
};

const Detail = ({ part, slug, onBack }: { part: PartFacts; slug: string; onBack: () => void }) => {
  const v = partDetail(part);
  return (
    <article className="cor-card pan-card" data-part-detail={part.id}>
      <div className="pan-card-head">
        {v.kind && <span className="pan-card-project">{v.kind}</span>}
        <h2 className="pan-card-title">{v.name}</h2>
      </div>
      <p className={`pan-map-state ${v.tone}`}>
        <span className="pan-dot" aria-hidden="true" />
        {v.colorWord} · {v.count}
      </p>
      <p className="pan-line muted">{v.clip}</p>
      {v.why && <p className="cor-text">{v.why}</p>}
      <section className="pan-section">
        <Label as="h3">{v.attentionHead}</Label>
        {v.attentionEmpty && <p className="pan-ok">{v.attentionEmpty}</p>}
        {v.attention.length > 0 && (
          <ul className="pan-behaviours">
            {v.attention.map((b) => (
              <li key={b.id} className="pan-behaviour" data-behaviour={b.id}>
                <q>{b.text}</q>
                <span className={b.tone === "bad" ? "pan-bad" : "pan-warn"}>{b.why}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="pan-section">
        <Label as="h3">{v.changesHead}</Label>
        {v.changesEmpty ? (
          <p className="pan-line muted">{v.changesEmpty}</p>
        ) : (
          <ul className="pan-changes">
            {v.changes.map((c, i) => (
              <li key={i} className="cor-text">
                {c}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="pan-acts">
        <CopiaDePrueba slug={slug} />
        <Btn kind="quiet" onClick={onBack} data-control="volver-al-mapa">
          {v.back}
        </Btn>
      </div>
    </article>
  );
};

export const ProductoPlace = () => {
  const w = words(PRODUCTO_WORDS);
  const q = useQuery({ queryKey: PRODUCTO_QUERY, queryFn: screenApi.producto, refetchInterval: 30_000, staleTime: 10_000 });
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<{ slug: string; id: string } | null>(null);
  const view = mapView(q.data, query);
  const opened = open ? q.data?.projects.find((p) => p.slug === open.slug)?.parts.find((p) => p.id === open.id) : undefined;
  return (
    <section className="pan-group" aria-label={view.title} data-producto-place>
      <h1 className="pan-title">{view.title}</h1>
      <p className="pan-sub">{view.lead}</p>
      {q.isError ? (
        <div className="cor-card pan-empty">
          <p className="cor-text">{w.readError}</p>
          <Btn kind="secondary" onClick={() => void q.refetch()}>
            {w.retry}
          </Btn>
        </div>
      ) : !q.data ? (
        <div className="cor-skel" style={{ height: 160 }} role="status" aria-busy="true" aria-label={w.loading} />
      ) : opened && open ? (
        <Detail part={opened} slug={open.slug} onBack={() => setOpen(null)} />
      ) : (
        <>
          <input className="cor-input pan-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={w.searchPlaceholder} aria-label={w.searchLabel} data-control="buscar-producto" />
          {view.empty && (
            <div className="cor-card pan-empty">
              <p className="cor-text">{view.empty}</p>
            </div>
          )}
          {view.projects.map((pr) => (
            <section key={pr.slug} className="pan-section" data-map-project={pr.slug}>
              {view.projects.length > 1 && <Label as="h2">{pr.title}</Label>}
              <div className="pan-map">
                {pr.tiles.map((t) => (
                  <button key={t.id} type="button" className={`cor-card pan-tile ${t.tone}`} onClick={() => setOpen({ slug: pr.slug, id: t.id })} aria-label={t.open} data-part={t.id}>
                    {t.kind && <span className="pan-card-project">{t.kind}</span>}
                    <span className="pan-tile-name">{t.name}</span>
                    <span className={`pan-map-state ${t.tone}`}>
                      <span className="pan-dot" aria-hidden="true" />
                      {t.colorWord}
                    </span>
                    <span className="pan-tile-count">{t.count}</span>
                    <span className="pan-line muted">{t.clip}</span>
                    {t.matched.map((m) => (
                      <span key={m} className="pan-line">
                        {m}
                      </span>
                    ))}
                    {/* PLA-I3-19: the simulated users' number, never the tile's colour. */}
                    {t.people && <span className="pan-line muted">{t.people}</span>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </section>
  );
};
