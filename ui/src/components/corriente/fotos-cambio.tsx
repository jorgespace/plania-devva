// PLA-I109: «Fotos del cambio», the one gallery. A delivery, a step's ficha, the final review and the release show the
// builder's photos of the delivered commit here: one tab per page, Escritorio / Teléfono, and for each step that
// photographed the page a thumbnail framed on the part that changed (outlined), with the step's words under it.
// «Ver grande» opens the whole page scrolled to that part. Pins (Señalar algo) land on the whole photo. Pure logic and
// words in lib/fotos-cambio.ts.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Btn, Opt } from "./parts";
import { altOf, captionOf, fotosAt, fotosCambioWords, paginasOf, puntoEnFoto, scrollTopOf, sizeWord, staleOf, ventanaOf, widthsOf, type Foto, type Width } from "@/lib/fotos-cambio";

/** A pin on a photo: the page (vista), the size, where on the whole photo (fractions), and its number. */
export type FotoPin = { vista: string; width: Width; x: number; y: number; n: number };

// The photo's own size on the element: without it the image has no height until it loads, the margin that frames the
// part puts its empty box above the frame and out of view, and a lazy image there never starts loading.
const Img = ({ src, alt, style, width, height }: { src: string; alt: string; style?: CSSProperties; width?: number | null; height?: number | null }) => {
  const [loaded, setLoaded] = useState<string | null>(null);
  return (
    <>
      <img src={src} alt={alt} decoding="async" loading="lazy" style={style} {...(width && height ? { width, height } : {})} onLoad={() => setLoaded(src)} data-loaded={loaded === src || undefined} />
      {loaded !== src && (
        <span className="fc-loading" role="status">
          {fotosCambioWords().cargando}
        </span>
      )}
    </>
  );
};

/** One thumbnail: the window of the whole photo around the part, the part outlined, pins on it. */
const Recorte = ({ f, pins, onPick }: { f: Foto; pins: FotoPin[]; onPick?: (x: number, y: number) => void }) => {
  const v = ventanaOf(f);
  const W = f.width ?? 1;
  const tall = Math.max(1, v.y1 - v.y0);
  // The window keeps the photo's width; its height is the part's window. A percentage margin is a share of the box's
  // width, so the image moves up by y0 / W of it.
  const frame: CSSProperties = v.whole ? {} : { aspectRatio: `${W} / ${tall}` };
  const img: CSSProperties = v.whole ? {} : { marginTop: `${(-v.y0 / W) * 100}%` };
  const H = f.height ?? 0;
  return (
    <div
      className="fc-recorte"
      style={frame}
      data-whole={v.whole || undefined}
      data-pinning={onPick ? "1" : undefined}
      onClick={
        onPick
          ? (e) => {
              const b = e.currentTarget.getBoundingClientRect();
              onPick(Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)));
            }
          : undefined
      }
    >
      <Img src={f.image_url} alt={altOf(f)} style={img} width={f.width} height={f.height} />
      {v.outline && <i className="fc-parte" aria-hidden style={{ left: `${v.outline.x * 100}%`, top: `${v.outline.y * 100}%`, width: `${v.outline.w * 100}%`, height: `${v.outline.h * 100}%` }} />}
      {pins.map((p) => {
        const y = v.whole || !H ? p.y : (p.y * H - v.y0) / tall;
        return y >= 0 && y <= 1 ? (
          <i key={p.n} className="cor-pin" style={{ left: `${p.x * 100}%`, top: `${y * 100}%` }} aria-hidden>
            {p.n}
          </i>
        ) : null;
      })}
    </div>
  );
};

/** PLA-I109-3: a small preview of one photo, framed on its part (the summary's strip, Te toca's card). */
export const FotoMini = ({ f }: { f: Foto }) => <Recorte f={f} pins={[]} />;

/** Publicar's sheet: the large view can step through several photos (arrows, and ← → on the keyboard). */
export type GrandeNav = { at: string; prev: string; next: string; onPrev: () => void; onNext: () => void };
/** The large view: the whole page, scrolled to the part, the part outlined. */
export const Grande = ({ f, pins, onClose, nav, caption }: { f: Foto; pins: FotoPin[]; onClose: () => void; nav?: GrandeNav; caption?: string | null }) => {
  const w = fotosCambioWords();
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const focus = useCallback((el: HTMLDivElement | null) => el?.focus(), []);
  const W = f.width ?? 1;
  const H = f.height ?? 0;
  const scroll = () => {
    const el = box.current;
    const im = img.current;
    if (!el || !im || !f.part) return;
    el.scrollTop = (scrollTopOf(f) / W) * im.clientWidth;
  };
  useEffect(scroll, [f]);
  return createPortal(
    <div className="cor-portal">
      <div
        className="cor-lightbox fc-grande"
        role="dialog"
        aria-modal="true"
        aria-label={altOf(f)}
        tabIndex={-1}
        ref={focus}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
          if (nav && e.key === "ArrowLeft") nav.onPrev();
          if (nav && e.key === "ArrowRight") nav.onNext();
        }}
        onClick={(e) => e.target === e.currentTarget && onClose()}
        data-lightbox
      >
        <div className="cor-lightbox-bar">
          {nav && <span className="fc-grande-at">{nav.at}</span>}
          <b>{nav ? (f.step?.title ?? f.label) : f.label}</b>
          <span className="cor-cap">{f.part ? w.whole : sizeWord(f.viewport === "phone" ? "phone" : "desktop")}</span>
          {nav && (
            <span className="fc-grande-nav">
              <Btn kind="secondary" small onClick={nav.onPrev} aria-label={nav.prev} data-control="fotos-anterior">
                ‹
              </Btn>
              <Btn kind="secondary" small onClick={nav.onNext} aria-label={nav.next} data-control="fotos-siguiente">
                ›
              </Btn>
            </span>
          )}
          <Btn kind="secondary" small onClick={onClose} data-control="fotos-cerrar">
            {w.cerrar}
          </Btn>
        </div>
        <div className="fc-grande-scroll" ref={box} tabIndex={0} role="group" aria-label={altOf(f)} data-width={f.viewport}>
          <div className="fc-grande-fit">
            <img ref={img} src={f.image_url} alt={altOf(f)} onLoad={scroll} />
            {f.part && H > 0 && <i className="fc-parte" aria-hidden style={{ left: `${(f.part.x / W) * 100}%`, top: `${(f.part.y / H) * 100}%`, width: `${(f.part.w / W) * 100}%`, height: `${(f.part.h / H) * 100}%` }} />}
            {pins.map((p) => (
              <i key={p.n} className="cor-pin" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} aria-hidden>
                {p.n}
              </i>
            ))}
          </div>
        </div>
        {caption && <p className="fc-grande-caption">{caption}</p>}
      </div>
    </div>,
    document.body,
  );
};

/**
 * The gallery. fotos: the change's photos (any order the server gives: step order). pins and onPin: Señalar algo, only
 * where a delivery is reviewed. vista: the page to open on (a pin's, a link's).
 */
export function FotosCambio({ fotos, pins = [], onPin, vista, compact }: { fotos: Foto[]; pins?: FotoPin[]; onPin?: (pin: Omit<FotoPin, "n">) => void; vista?: string | null; compact?: boolean }) {
  const w = fotosCambioWords();
  const paginas = paginasOf(fotos);
  const [key, setKey] = useState<string | null>(vista ?? null);
  const p = paginas.find((x) => x.key === key) ?? paginas[0];
  const widths = p ? widthsOf(p) : [];
  const [width, setWidth] = useState<Width>("desktop");
  const shown: Width = widths.includes(width) ? width : (widths[0] ?? "desktop");
  const [grande, setGrande] = useState<Foto | null>(null);
  const origen = useRef<HTMLButtonElement | null>(null);
  if (!p) return null;
  const list = fotosAt(p, shown);
  const pinsOf = (f: Foto) => pins.filter((x) => x.vista === f.key && x.width === shown);
  const cerrar = () => {
    setGrande(null);
    const el = origen.current;
    requestAnimationFrame(() => el?.focus());
  };
  return (
    <section className={`fc${compact ? " compact" : ""}`} aria-label={w.title} data-fotos-cambio={fotos.length}>
      {(paginas.length > 1 || widths.length > 1) && (
        <div className="fc-bar">
          {paginas.length > 1 && (
            <div className="cor-tabs fc-tabs" role="tablist" aria-label={w.pages}>
              {paginas.map((x) => (
                <button key={x.key} type="button" role="tab" aria-selected={x.key === p.key} className="cor-tab" onClick={() => setKey(x.key)} data-vista={x.key}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          {widths.length > 1 && (
            <span className="cor-segbox" role="group" aria-label={w.size}>
              {widths.map((x) => (
                <Opt key={x} on={shown === x} onClick={() => setWidth(x)} data-width={x}>
                  {sizeWord(x)}
                </Opt>
              ))}
            </span>
          )}
        </div>
      )}
      <div className="fc-list" data-width={shown}>
        {list.map((f) => {
          const caption = captionOf(f);
          const stale = staleOf(f);
          return (
            <figure key={f.id} className="fc-foto" data-foto={f.id} data-stale={stale ? "1" : undefined}>
              {onPin ? (
                <div className="fc-marco" data-pinning="1">
                  <Recorte f={f} pins={pinsOf(f)} onPick={(x, y) => onPin({ vista: f.key, width: shown, ...puntoEnFoto(f, x, y) })} />
                </div>
              ) : (
                <button
                  type="button"
                  className="fc-marco"
                  title={w.grande}
                  onClick={(e) => {
                    origen.current = e.currentTarget;
                    setGrande(f);
                  }}
                  data-control="fotos-grande"
                >
                  <span className="sr-only">{`${w.grande}: ${altOf(f)}. `}</span>
                  <Recorte f={f} pins={pinsOf(f)} />
                </button>
              )}
              {(caption || stale || onPin) && (
                <figcaption className="fc-pie">
                  {caption && <span className="fc-frase">{caption}</span>}
                  {stale && <span className="fc-stale">{stale}</span>}
                  {onPin && (
                    <Btn
                      kind="quiet"
                      small
                      onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                        origen.current = e.currentTarget;
                        setGrande(f);
                      }}
                      data-control="fotos-grande"
                    >
                      {w.grande}
                    </Btn>
                  )}
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>
      {grande && <Grande f={grande} pins={pinsOf(grande)} onClose={cerrar} />}
    </section>
  );
}
