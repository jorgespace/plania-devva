// Mapa redesign (canvas «Todo, Mapa y Marca redesign», boards Mapa*, MapaPiezas): the drawing of a read map. Where each
// part sits is lib/mapa-layout.ts; what stands out when one is chosen is lib/mapa-vista.ts (mapaFocus). This file only
// paints: the glow and the ring of the menu bar, the lines (cut short of each circle), the corner tags, and each part
// as a circle with its photo inside, a dot on its edge for each screen beyond the first and its name beside it.
import { useId } from "react";
import { Link } from "react-router";
import { Image as ImageIcon } from "lucide-react";
import { mainScreen, type MapaMap } from "@/lib/mapa-door";
import type { MapaLayout, MapaNode } from "@/lib/mapa-layout";
import { partPhoto, type MapaFocus } from "@/lib/mapa-vista";

const f1 = (n: number) => Math.round(n * 10) / 10;

/** A screen with no photo yet: a dashed frame with a picture sign (and the words, when there is room). */
export const NoFoto = ({ w, h, label }: { w?: number; h?: number; label?: string }) => (
  <span className="mpn-nofoto" style={w ? { width: w, height: h } : undefined} aria-hidden>
    <ImageIcon size={h ? Math.max(10, Math.min(22, Math.round(h * 0.45))) : 22} />
    {label}
  </span>
);

/** A screen's photo as a small frame, or the dashed one. */
export const Thumb = ({ url, w, h }: { url: string | null; w: number; h: number }) =>
  url ? (
    <span className="mpn-thumb" style={{ width: w, height: h }} aria-hidden>
      <img alt="" src={url} loading="lazy" />
    </span>
  ) : (
    <NoFoto w={w} h={h} />
  );

export function Dibujo({ layout, map, focus, small, hrefOf, sinWord }: { layout: MapaLayout; map: MapaMap; focus: MapaFocus; small?: boolean; hrefOf: (key: string) => string; sinWord: string }) {
  const mask = useId().replace(/:/g, "");
  const lit = (k: string) => !focus.keep || focus.keep.has(k) || focus.sel === k;
  const glowAt = layout.ring ?? (() => {
    const home = layout.nodes.find((n) => n.home);
    return home ? { cx: home.x, cy: home.y, rx: 300 * layout.scale, ry: 190 * layout.scale } : null;
  })();
  return (
    <>
      {glowAt && <span className="mpn-glow" style={{ left: glowAt.cx, top: glowAt.cy, width: f1(glowAt.rx * 2.5), height: f1(glowAt.ry * 2.7) }} aria-hidden />}
      <svg className="mpn-lines" width={layout.w} height={layout.h} aria-hidden>
        <defs>
          <mask id={mask} maskUnits="userSpaceOnUse" x={0} y={0} width={layout.w} height={layout.h}>
            <rect x={0} y={0} width={layout.w} height={layout.h} fill="#fff" />
            {layout.nodes.map((n) => (
              <circle key={n.key} cx={n.x} cy={n.y} r={n.r + 7} fill="#000" />
            ))}
            {/* Lines pass behind the names, never through their words. */}
            {layout.nodes.map((n) => (
              <rect key={`n-${n.key}`} x={n.label.x - 3} y={n.label.y - 1} width={n.label.w + 6} height={n.label.h + 2} rx={6} fill="#000" />
            ))}
          </mask>
        </defs>
        {layout.ring && <ellipse className={`mpn-ring${focus.keep ? " dim" : ""}`} cx={layout.ring.cx} cy={layout.ring.cy} rx={layout.ring.rx} ry={layout.ring.ry} />}
        <g mask={`url(#${mask})`}>
          {layout.lines.map((l) => {
            const hot = !!focus.sel && (l.a === focus.sel || l.b === focus.sel);
            // A corner's extra lines show only while one of their ends is chosen.
            if (l.quiet && !hot) return null;
            const tone = hot ? "hot" : focus.keep ? "dim" : l.weak ? "weak" : "";
            return <path key={`${l.a}-${l.b}`} d={l.d} className={tone || undefined} style={{ strokeWidth: l.weak ? 1 : f1(hot ? Math.max(1.5, l.width) : l.width) }} data-line={`${l.a}-${l.b}`} data-n={l.n} />;
          })}
        </g>
      </svg>
      {layout.tags.map((t) => (
        <span key={t.kind} className={`mpn-tag${t.kind === "barra" ? " blue" : ""}`} style={{ left: t.x + t.w / 2, top: t.y + t.h / 2 }} data-tag={t.kind}>
          {t.text}
        </span>
      ))}
      {layout.nodes.map((n) => (
        <Parte key={n.key} n={n} map={map} sel={focus.sel === n.key} warn={focus.warn.has(n.key)} dim={!lit(n.key)} small={small} to={hrefOf(n.key)} sinWord={sinWord} />
      ))}
    </>
  );
}

function Parte({ n, map, sel, warn, dim, small, to, sinWord }: { n: MapaNode; map: MapaMap; sel: boolean; warn: boolean; dim: boolean; small?: boolean; to: string; sinWord: string }) {
  const main = mainScreen(map, n.key);
  // A part whose main screen only leads elsewhere shows the photo of where it lands, if any.
  const lands = main && map.redirects?.[main.route] ? map.screens.find((s) => s.route === map.redirects![main.route]) : null;
  const photo = partPhoto(map, n.key, main?.route ?? null) ?? (lands ? (map.photos?.[lands.route]?.url ?? null) : null);
  const dots = Math.min(24, Math.max(0, n.screens - 1));
  const sub = warn ? `${n.sub} · ${sinWord}` : n.sub;
  const name = map.parts.find((x) => x.key === n.key);
  return (
    <>
      <Link
        className="mpn-o"
        to={to}
        style={{ left: n.x - n.r, top: n.y - n.r, width: 2 * n.r, height: 2 * n.r }}
        data-part={n.key}
        data-place={n.home ? "inicio" : n.place}
        data-sel={sel || undefined}
        data-warn={warn || undefined}
        data-dim={dim || undefined}
        aria-current={sel ? "true" : undefined}
        aria-label={`${n.name}, ${sub}`}
      >
        <span className="mpn-tile" style={{ width: n.tile.w, height: n.tile.h }}>
          {photo ? <img alt="" src={photo} loading="lazy" /> : <NoFoto w={n.tile.w} h={n.tile.h} />}
        </span>
        {Array.from({ length: dots }, (_, i) => {
          const a = -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / dots;
          return <i key={i} className="mpn-dot" style={{ left: f1(n.r + Math.cos(a) * n.r), top: f1(n.r + Math.sin(a) * n.r) }} />;
        })}
        {warn && <span className="mpn-warn" aria-hidden />}
      </Link>
      <span
        className={`mpn-name${small ? " sm" : ""}`}
        style={{ left: n.label.x, top: n.label.y, width: n.label.w, height: n.label.h }}
        data-name={n.key}
        data-side={n.side}
        data-dim={dim || undefined}
        data-name-by={name?.nameBy}
        aria-hidden
      >
        <b>{n.name}</b>
        <em className={warn ? "warn" : undefined}>{sub}</em>
      </span>
    </>
  );
}
