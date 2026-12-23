// PLA-I90 (PLA-IDEA42): a project's Panel, its entry, centred on the work and not on the agents. The open things in
// orbit (components/orbitas/sistema.tsx) over the whole width, zoomable; «Te toca» as one amber button; a drawer that
// slides in with a thing's card or the list of what waits on the owner when one is clicked; and the same Pedir bar at
// the foot as every other door. Every thing comes from
// the list's own read (lib/cosas.ts), so the Panel and the list (Todo) never disagree; the rules are lib/orbitas.ts.
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { Decision, OrgProject } from "@/lib/api";
import { machineWaits } from "@/lib/a-la-vez";
import type { Tab } from "@/lib/corriente";
import { cosasOf, tipoName, type Cosa, type Cosas } from "@/lib/cosas";
import { words } from "@/lib/i18n";
import { orbitasOf } from "@/lib/orbitas";
import { rutaLine } from "@/lib/ruta-acertada";
import { ORBITAS } from "@/lib/orbitas-words";
import { Picked, TocaLista } from "../orbitas/columna";
import { Leyenda, OWNER_HOT, PHONE_W, Sistema, placeOf, stageFor, stageForPhone, stageForSheet, useBox, type Box, type Stage } from "../orbitas/sistema";
import { EnHoja } from "./ficha-mesa-contexto";
import { useFicha } from "./listas";
import { ArrowLeft, CircleHelp, X } from "lucide-react";

export type PanelLinks = {
  /** A door of the project (the list, Hecho, Equipo, Máquinas, Despliegue). */
  door: (t: Tab) => string;
  /** Where a thing opens (its ficha, its step, its delivery), coming back to the Panel. */
  open: (c: Cosa) => string;
};

/** What changes in the project's own snapshot when a thing moves: the reads that the live stream does not refresh by
 *  itself (the ideas' stops, the steps done) are read again when it does. */
const markOf = (p: OrgProject): string =>
  [
    ...(p.pedidos ?? []).map((x) => `${x.key}:${x.stop}:${x.state ?? ""}`),
    ...(p.tablero?.initiatives ?? []).flatMap((i) => i.tickets.map((t) => `${t.key}:${t.etapa.etapa}`)),
    ...(p.tablero?.loose ?? []).map((t) => `${t.key}:${t.etapa.etapa}`),
    p.tablero?.loose_done ?? 0,
    p.tablero?.done_initiatives?.length ?? 0,
  ].join("|");

/** The drawer's width and the room it takes from the orbits when it is open, in px. */
const DRAWER_W = 400;
const DRAWER_ROOM = DRAWER_W + 24;
/** Below this width of the map the drawer is a sheet from the bottom. */
const SHEET_W = 760;
/** Panel redesign (Movil): the row of controls over a phone's map («Cómo leerlo», «Te toca»), and the least room the
 *  map keeps above an open sheet (the sheet's body scrolls instead), in px. */
const TOOLS_H = 54;
const MAP_MIN = 250;
/** How far the orbits zoom in. */
const Z_MAX = 3;
/** The value of sel= that opens «Te toca» in the drawer. */
const TOCA = "_toca";

/** The camera over the orbits: a zoom (1 = the whole system fits) and a pan, in px on the page. */
type Cam = { z: number; x: number; y: number };
type Geo = { fit: number; aw: number; ah: number; st: Stage };
const FIT: Cam = { z: 1, x: 0, y: 0 };
/** Keep the zoom in range and the system on screen: at 1 it is centred; zoomed in, it can move until its edge reaches
 *  the middle of the view, no further. */
function clampCam(c: Cam, g: Geo): Cam {
  const z = Math.min(Z_MAX, Math.max(1, c.z));
  if (z < 1.001) return FIT;
  const s = g.fit * z;
  const mx = Math.max(0, (g.st.w * s - g.aw) / 2 + g.aw / 3);
  const my = Math.max(0, (g.st.h * s - g.ah) / 2 + g.ah / 3);
  return { z, x: Math.max(-mx, Math.min(mx, c.x)), y: Math.max(-my, Math.min(my, c.y)) };
}
/** The height the camera centres on: the middle of the stage (on a computer, the rings' centre; on a phone the stage
 *  keeps more room above the rings than below, for the row of buttons over the map). */
const midY = (st: Stage) => st.h / 2 + 2;
/** Where the stage's top-left corner goes for a camera. */
const originOf = (c: Cam, g: Geo) => {
  const s = g.fit * c.z;
  return { s, tx: g.aw / 2 - g.st.cx * s + c.x, ty: g.ah / 2 - midY(g.st) * s + c.y };
};
/** Zoom to `z` keeping the stage point under (mx, my) where it is. */
function zoomAt(c: Cam, z: number, mx: number, my: number, g: Geo): Cam {
  const { s, tx, ty } = originOf(c, g);
  const sx = (mx - tx) / s;
  const sy = (my - ty) / s;
  const nz = Math.min(Z_MAX, Math.max(1, z));
  const ns = g.fit * nz;
  return clampCam({ z: nz, x: mx - sx * ns - (g.aw / 2 - g.st.cx * ns), y: my - sy * ns - (g.ah / 2 - midY(g.st) * ns) }, g);
}

export const Panel = ({
  p,
  decisions,
  companyPaused = false,
  now,
  links,
  actOf,
  bottom,
  mandoOf,
}: {
  p: OrgProject;
  decisions: Decision[];
  companyPaused?: boolean;
  /** The minute's clock (lib/use-minute). */
  now: number;
  timeZone?: string;
  links: PanelLinks;
  /** A thing's lever: the list's own (components/corriente/palanca.tsx). `primary`: the screen's one white button. */
  actOf?: (c: Cosa, primary: boolean, cosas: Cosas) => ReactNode;
  bottom?: (cosas: Cosas) => ReactNode;
  /** PLA-I90-5: a thing's menu («⋯»: Descartar, Pausar, Mover…), Todo's own (components/corriente/mando.tsx). */
  mandoOf?: (c: Cosa) => ReactNode;
}) => {
  const w = words(ORBITAS);
  const client = useQueryClient();
  const f = useFicha(p.slug);
  const cosas = useMemo(() => cosasOf({ p, decisions, ficha: f.data ?? null, companyPaused }), [p, decisions, f.data, companyPaused]);
  const paused = p.paused || companyPaused;
  const o = useMemo(() => orbitasOf(cosas, { now, paused }), [cosas, now, paused]);
  const [howTo, setHowTo] = useState(false);
  const mark = markOf(p);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void client.invalidateQueries({ queryKey: ["company-ficha", p.slug] });
  }, [mark, p.slug, client]);

  // PLA-I90-5: the drawer opens on a click and lives in the address (sel=), so a reload or a way back keeps it: a
  // thing's card (sel=<its glyph>) or «Te toca» (sel=_toca). With none, the orbits have the whole width.
  const [params, setParams] = useSearchParams();
  const asked = params.get("sel");
  const mode: "toca" | "cosa" | null = asked === TOCA && o.toca.length > 0 ? "toca" : asked && o.byId.has(asked) ? "cosa" : null;
  const selected = mode === "cosa" ? asked : null;
  const onSelect = (id: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set("sel", id);
        else next.delete("sel");
        return next;
      },
      { replace: true },
    );
  // Esc closes «Cómo leerlo» first.
  useEffect(() => {
    if (!howTo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setHowTo(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [howTo]);
  // Esc closes the drawer first; only then is it the page's (out of the project).
  useEffect(() => {
    if (!asked) return;
    const onKey = (e: KeyboardEvent) => {
      // Never while the owner types (a change request inside a row, the Pedir bar): Esc is that field's.
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      onSelect(null);
    };
    // Capture: this runs before the page's own Esc (which steps out of the project) and marks the key as used.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // The glyph lit by the pointer here or from «Te toca».
  const [hot, setHot] = useState<string | null>(null);

  // The map takes the whole width; an open drawer takes its room from the right and the system slides over.
  const [boxEl, boxRef] = useState<HTMLElement | null>(null);
  const box = useBox(boxEl);
  const open = mode !== null;
  // PLA-I90-5: the universe on every window, a phone too (never a list: that is Todo). Where the drawer would leave
  // the orbits too little room it rises from the bottom as a sheet over them instead.
  const sheet = box.w > 0 && box.w < SHEET_W;
  const aw = Math.max(160, box.w - (open && !sheet ? DRAWER_ROOM : 0));
  const ah = Math.max(160, box.h);
  const pad = sheet ? 8 : 40;
  // The rings' shape follows the whole map, not the room the drawer leaves, so opening it does not reshape them.
  const phone = sheet && box.w < PHONE_W;
  // Panel redesign (MovilCajon): on a phone the drawer rises as a sheet over the lower part of the map, never so tall
  // that less than MAP_MIN is left above it (its body scrolls instead), and the whole map refits into the room between
  // the row of controls and the sheet.
  const [drawerEl, drawerRef] = useState<HTMLElement | null>(null);
  const sheetBox = useBox(drawerEl);
  const sheetCap = Math.max(160, Math.min(box.h * 0.66, box.h - TOOLS_H - MAP_MIN));
  const refit = phone && open;
  const roomH = refit ? Math.max(120, box.h - TOOLS_H - Math.min(sheetBox.h, sheetCap) - 8) : 0;
  const st = useMemo(
    () => (refit ? stageForSheet(box.w - pad, roomH) : phone ? stageForPhone(box.w - pad, Math.max(160, box.h - 24)) : stageFor((box.w - pad) / Math.max(160, box.h - 24))),
    [box.w, box.h, pad, phone, refit, roomH],
  );
  // With the sheet open a toast drops in at the top of the map, under «Cómo leerlo» / «Te toca»: never over the sheet,
  // nor over the picked thing's name just above it (panel-nuevo.css reads --ob-toast-top).
  useEffect(() => {
    if (!refit || !boxEl) return;
    document.body.style.setProperty("--ob-toast-top", `${Math.round(boxEl.getBoundingClientRect().top + TOOLS_H + 4)}px`);
    return () => {
      document.body.style.removeProperty("--ob-toast-top");
    };
  }, [refit, boxEl, box.h]);
  const fit = refit ? Math.min((aw - pad) / st.w, roomH / st.h) : Math.max(0.3, Math.min((aw - pad) / st.w, (ah - 24) / st.h));
  const geo: Geo = { fit, aw, ah, st };
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const [cam, setCamRaw] = useState<Cam>(FIT);
  const setCam = (f: (c: Cam) => Cam) => setCamRaw((x) => f(x));
  const c = refit ? FIT : clampCam(cam, geo);
  const camRef = useRef(c);
  camRef.current = c;
  const o0 = originOf(c, geo);
  const scale = o0.s;
  const tx = o0.tx;
  const ty = refit ? TOOLS_H + (roomH - st.h * scale) / 2 : o0.ty;
  // On a phone's whole map the names keep clear of the controls over it (the row at the top, Pedir at the bottom
  // right), in stage px.
  const toStage = (b: Box): Box => [(b[0] - tx) / scale, (b[1] - ty) / scale, (b[2] - tx) / scale, (b[3] - ty) / scale];
  const avoid: Box[] = phone && !refit && c.z < 1.001 ? [toStage([-1e4, -1e4, 1e4, TOOLS_H]), toStage([box.w - 158, box.h - 64, 1e4, 1e4])] : [];
  // While a hand moves the map (a drag, a pinch, a wheel) it follows at once; buttons and keys glide.
  // It starts live too, so the orbits do not glide in from the corner before the map's size is known.
  const [live, setLive] = useState(true);
  useEffect(() => {
    if (box.w === 0) return;
    const t = setTimeout(() => setLive(false), 60);
    return () => clearTimeout(t);
  }, [box.w === 0]);
  const liveT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goLive = () => {
    setLive(true);
    if (liveT.current) clearTimeout(liveT.current);
    liveT.current = setTimeout(() => setLive(false), 160);
  };
  // Another project starts at the whole system, not at the last one's zoom.
  useEffect(() => {
    setCamRaw(FIT);
    setHot(null);
  }, [p.slug]);
  // Zoomed in, the thing picked stays in view: the map slides just enough when the drawer takes its room or the
  // glyph sits past an edge.
  useEffect(() => {
    if (!selected || c.z < 1.001) return;
    const pt = o.byId.get(selected);
    if (!pt) return;
    const [px, py] = placeOf(pt, st);
    const m = 48 + pt.size * scale;
    const sx = tx + px * scale;
    const sy = ty + py * scale;
    const dx = sx < m ? m - sx : sx > aw - m ? aw - m - sx : 0;
    const dy = sy < m ? m - sy : sy > ah - m ? ah - m - sy : 0;
    if (dx || dy) setCam((x) => clampCam({ ...x, x: x.x + dx, y: x.y + dy }, geoRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, aw]);
  const zoomBy = (f: number) => setCam((x) => zoomAt(x, x.z * f, geoRef.current.aw / 2, geoRef.current.ah / 2, geoRef.current));
  const fitAll = () => setCam(() => FIT);

  useEffect(() => {
    if (!boxEl) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(".ob-float")) return;
      const r = boxEl.getBoundingClientRect();
      // The mouse wheel zooms where the pointer is, like a map; so does a pinch (Ctrl + wheel). A sideways swipe on
      // a trackpad moves a zoomed map instead.
      e.preventDefault();
      goLive();
      if (!e.ctrlKey && !e.metaKey && camRef.current.z >= 1.001 && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        setCam((x) => clampCam({ ...x, x: x.x - e.deltaX }, geoRef.current));
        return;
      }
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const k = e.ctrlKey || e.metaKey ? 0.01 : 0.0025;
      setCam((x) => zoomAt(x, x.z * Math.exp(-Math.max(-60, Math.min(60, dy)) * k), e.clientX - r.left, e.clientY - r.top, geoRef.current));
    };
    boxEl.addEventListener("wheel", onWheel, { passive: false });
    return () => boxEl.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxEl]);
  // + and - zoom, 0 shows it all; never while the owner types.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") zoomBy(1.4);
      else if (e.key === "-" || e.key === "_") zoomBy(1 / 1.4);
      else if (e.key === "0") fitAll();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A drag on the empty map moves it once zoomed; two fingers pinch to zoom; a click there (no drag) closes the drawer.
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);
  // The empty map only: a menu opened from the drawer lives in a portal outside the map, yet its React events bubble
  // here; a click there is not a click on the map.
  const onBg = (t: EventTarget | null) => t instanceof Node && !!boxEl?.contains(t) && !(t as HTMLElement).closest?.(".ob-g, .ob-float, .ob-core-toca");
  const spread = () => {
    const [a, b] = [...touches.current.values()];
    return a && b ? { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 } : null;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const sp = spread();
      if (sp) {
        pinch.current = { d: sp.d, z: c.z };
        drag.current = null;
        return;
      }
    }
    if (e.button !== 0 || !onBg(e.target)) return;
    drag.current = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pz = pinch.current;
    const sp = pz && spread();
    if (pz && sp && boxEl) {
      const r = boxEl.getBoundingClientRect();
      goLive();
      setCam((x) => zoomAt(x, (pz.z * sp.d) / pz.d, sp.mx - r.left, sp.my - r.top, geoRef.current));
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (c.z < 1.001) return;
    if (!d.moved) (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    d.moved = true;
    goLive();
    setCam((x) => clampCam({ ...x, x: d.cx + dx, y: d.cy + dy }, geoRef.current));
  };
  const onPointerUp = (e: PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current) {
      if (touches.current.size < 2) pinch.current = null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && onBg(e.target) && open) onSelect(null);
  };
  const onDoubleClick = (e: MouseEvent) => {
    if (!onBg(e.target) || !boxEl) return;
    const r = boxEl.getBoundingClientRect();
    setCam((x) => zoomAt(x, x.z * 1.6, e.clientX - r.left, e.clientY - r.top, geoRef.current));
  };

  const act = actOf ? (x: Cosa, primary: boolean) => actOf(x, primary && !paused, cosas) : undefined;
  // Paused, the core says so; the corner only carries what the machine holds.
  const status: string | null = null;
  const waits = paused ? 0 : machineWaits(p.runner);
  // PLA-I111-6: «Ruta acertada N de M», and why Design is the default when the routes missed too often.
  const ruta = rutaLine(p.ruta);
  const f0 = w.frase(o.frase, p.title);
  // The page's heading, for a screen reader: what the orbits say at a glance.
  const heading = (
    <h1 className="ob-sr" data-frase>
      {f0.main + f0.owner + f0.stopped}
    </h1>
  );

  const picked = selected ? (o.byId.get(selected) ?? null) : null;
  // What opens inside the drawer (a change request under «Pedir ajuste», an error) is brought into view.
  // Panel redesign: never with scrollIntoView, which ignores the card's pinned title and stopped with a row cut in
  // half under it. In an item's card the body scrolls only when what opened does not fit, and only far enough to put
  // the lever row whole just under the pinned title. In the Te toca list a card whose open form is already in view
  // does not move; otherwise the card comes to the list's top padding, with its name above the form (room is added at
  // the list's end while the form is open, if the list is too short to get there). When the form closes (Cancelar, or
  // sent) the body goes back to where it was, snapped so that no Te toca card is left cut at the top.
  const [bodyEl, bodyRef] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!bodyEl || typeof MutationObserver === "undefined") return;
    const motion = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
    // Where the body was when a form opened; null while none is open. `tail`: the list that was given room at its end.
    let before: number | null = null;
    let tail: HTMLElement | null = null;
    // The Te toca cards, as [top, bottom] in the body's scroll coordinates, and the first card's offset (the list's
    // top padding).
    const cardsAt = () => {
      const o = bodyEl.getBoundingClientRect().top - bodyEl.scrollTop;
      const cards = [...bodyEl.querySelectorAll<HTMLElement>(":scope .ob-tl > li")].map((c) => { const r = c.getBoundingClientRect(); return [r.top - o, r.bottom - o] as const; });
      return { cards, lead: cards[0]?.[0] ?? 0 };
    };
    const cutAt = (cards: (readonly [number, number])[], pos: number) => cards.some(([t, b]) => t < pos - 0.5 && b > pos + 0.5);
    const bring = (n: HTMLElement) => {
      const top = bodyEl.getBoundingClientRect().top;
      const head = bodyEl.querySelector<HTMLElement>(".ob-card.pick > .ob-head");
      const foot = bodyEl.querySelector<HTMLElement>(".ob-card.pick > footer");
      // Where the footer rests once stuck (it may still sit lower, in flow, while the layout settles).
      const room = bodyEl.clientHeight - (foot ? foot.offsetHeight : 12);
      const card = head ? null : n.closest<HTMLElement>(".ob-tl > li");
      let to: number;
      if (card) {
        const cb = card.getBoundingClientRect();
        if (cb.top - top >= 0 && cb.bottom - top <= room) return;
        to = Math.round(bodyEl.scrollTop + cb.top - top - cardsAt().lead);
        const short = to - (bodyEl.scrollHeight - bodyEl.clientHeight);
        if (short > 0 && card.parentElement) {
          tail = card.parentElement;
          // Rounded up: the body's scroll height is a whole number, and a pixel short leaves a sliver of the card above.
          tail.style.paddingBottom = `${Math.ceil(parseFloat(getComputedStyle(tail).paddingBottom) + short) + 1}px`;
        }
      } else {
        // The pinned title's bottom, without its fade; the card's sticky footer, when there is one, ends the room.
        const pinned = head ? head.getBoundingClientRect().bottom - 16 - top : 0;
        const nb = n.getBoundingClientRect();
        if (nb.bottom - top <= room && nb.top - top >= pinned) return;
        const row = n.closest<HTMLElement>(".ob-lever") ?? n;
        to = Math.min(bodyEl.scrollHeight - bodyEl.clientHeight, bodyEl.scrollTop + row.getBoundingClientRect().top - top - pinned);
      }
      bodyEl.scrollTo({ top: Math.max(0, to), behavior: motion() });
    };
    const mo = new MutationObserver((list) => {
      for (const m of list)
        for (const n of m.addedNodes)
          if (n instanceof HTMLElement && n.matches(".cor-ajuste, [role=alert]")) {
            if (n.matches(".cor-ajuste") && before === null) before = bodyEl.scrollTop;
            // Once this batch of changes is in (the Ahora / Luego rows step aside while a form is open). A task, not an
            // animation frame: frames do not run in a page in the background, and reading a box lays the page out anyway.
            setTimeout(() => bring(n), 0);
            if (n.matches(".cor-ajuste")) n.querySelector<HTMLElement>("button, textarea")?.focus({ preventScroll: true });
          }
      // The form closed: the room added at the list's end goes, and the body goes back to where it was.
      if (before !== null && !bodyEl.querySelector(".cor-ajuste")) {
        const back = before;
        before = null;
        if (tail) {
          tail.style.paddingBottom = "";
          tail = null;
        }
        setTimeout(() => {
          const max = bodyEl.scrollHeight - bodyEl.clientHeight;
          let to = Math.min(back, max);
          // In the Te toca list, the nearest resting place where no card is cut at the top.
          const { cards, lead } = cardsAt();
          if (cards.length && cutAt(cards, to)) {
            const spots = [0, ...cards.map(([t]) => t - lead), max].filter((x) => x >= 0 && x <= max && !cutAt(cards, x));
            to = spots.reduce((a, x) => (Math.abs(x - back) < Math.abs(a - back) ? x : a), spots[0] ?? 0);
          }
          bodyEl.scrollTo({ top: to, behavior: motion() });
        }, 0);
      }
    });
    mo.observe(bodyEl, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [bodyEl]);
  const pct = Math.round(c.z * 100);
  return (
    // Panel redesign: the Panel wears the new pages' look (.fh, ficha-hoja.css), and what it opens in a portal (the
    // «⋯» menu) wears it too (EnHoja: .fh-pop). The page around it is panel-nuevo.css.
    <EnHoja.Provider value>
    <div className={paused ? "ob-panel fh paused" : "ob-panel fh"} role="group" data-panel={p.slug} aria-label={w.aria(p.title)}>
      <div className="ob-main">
        {heading}
        <div
          className={["ob-box", open && "open", sheet && "sheet", c.z > 1.001 && "zoomed", live && "live"].filter(Boolean).join(" ")}
          ref={boxRef}
          data-abiertas={o.counts.total}
          data-zoom={c.z.toFixed(2)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={(e) => {
            drag.current = null;
            touches.current.delete(e.pointerId);
            pinch.current = null;
          }}
          onDoubleClick={onDoubleClick}
        >
          <div className="ob-float ob-tools">
            {o.counts.total > 0 && (
              <button type="button" className="ob-tool" aria-expanded={howTo} aria-controls="ob-howto" onClick={() => setHowTo((v) => !v)} data-control="orbitas-leyenda">
                <CircleHelp aria-hidden="true" />
                {w.howTo}
              </button>
            )}
            {howTo && (
              <div id="ob-howto" className="ob-howto">
                <h2>{w.legendName}</h2>
                <Leyenda />
              </div>
            )}
            {(status || waits > 0) && (
              <p className="ob-status" data-machine={waits > 0 ? "" : undefined}>
                {status}
                {status && waits > 0 ? " " : ""}
                {waits > 0 ? w.machine(waits, p.runner?.machine?.short ?? null) : ""}
              </p>
            )}
            {ruta && (
              <p className="ob-status ob-ruta" title={ruta.tip} data-ruta={ruta.why ? "diseno" : "ok"}>
                {ruta.score}
                {ruta.why && <span className="ob-ruta-why">{ruta.why}</span>}
              </p>
            )}
          </div>

          {o.toca.length > 0 && (
            <button
              type="button"
              className="ob-float ob-pill"
              aria-expanded={mode === "toca"}
              aria-controls="ob-drawer"
              aria-label={w.tocaPillAria(o.toca.length)}
              onClick={() => onSelect(mode === "toca" ? null : TOCA)}
              onMouseEnter={() => setHot(OWNER_HOT)}
              onMouseLeave={() => setHot(null)}
              onFocus={() => setHot(OWNER_HOT)}
              onBlur={() => setHot(null)}
              data-control="orbitas-toca"
            >
              {w.tocaPill}
              <b>{o.toca.length}</b>
            </button>
          )}

          <div className="ob-view">
            <div className="ob-cam" style={{ transform: `translate(${tx}px, ${ty}px)` }}>
              <Sistema o={o} selected={selected} onSelect={onSelect} paused={paused} scale={scale} hot={hot} onHot={setHot} g={st} onToca={() => onSelect(mode === "toca" ? null : TOCA)} phone={phone} only={refit} avoid={avoid} />
            </div>
          </div>

          {/* Panel redesign (Vacio): an empty project says, at the foot of the map, where a request will appear. */}
          {o.frase.main === "empty" && <p className="ob-float ob-empty-hint">{w.sub.empty}</p>}

          {o.counts.total > 0 && (
            <div className="ob-float ob-zoom" role="group" aria-label={w.zoomHint}>
              <button type="button" onClick={() => zoomBy(1 / 1.4)} disabled={c.z < 1.001} aria-label={w.zoomOut} title={w.zoomOut} data-control="orbitas-alejar">
                −
              </button>
              <button type="button" className="pct" onClick={fitAll} disabled={c.z < 1.001} title={`${w.zoomFit} · ${w.zoomHint}`} data-control="orbitas-ver-todo">
                {c.z < 1.001 ? "100 %" : `${pct} %`}
              </button>
              <button type="button" onClick={() => zoomBy(1.4)} disabled={c.z >= Z_MAX} aria-label={w.zoomIn} title={w.zoomIn} data-control="orbitas-acercar">
                +
              </button>
            </div>
          )}

          <aside ref={drawerRef} id="ob-drawer" className="ob-float ob-drawer" data-open={open || undefined} inert={!open} aria-label={mode === "toca" ? w.toca(o.toca.length) : (picked?.title ?? w.system)} style={sheet ? (phone ? { maxHeight: sheetCap } : undefined) : { width: DRAWER_W }}>
            <header className="ob-dh">
              {mode === "toca" ? (
                <h2>
                  {w.tocaPill}
                  <b>{o.toca.length}</b>
                </h2>
              ) : o.toca.length > 0 && picked?.estado === "owner" ? (
                <button type="button" className="ob-back" onClick={() => onSelect(TOCA)} data-control="orbitas-volver-toca">
                  <ArrowLeft aria-hidden="true" />
                  {w.backToca(o.toca.length)}
                </button>
              ) : picked?.folded ? (
                <span className="ob-dh-kind">{w.rings[picked.ring]}</span>
              ) : picked?.cosa ? (
                <span className="ob-dh-kind">{tipoName(picked.cosa.tipo)}</span>
              ) : (
                <span />
              )}
              <span className="ob-head-end">
                {mode === "cosa" && picked?.cosa ? mandoOf?.(picked.cosa) : null}
                <button type="button" className="ob-x" aria-label={w.close} title={w.close} onClick={() => onSelect(null)} data-control="orbitas-cerrar">
                  <X aria-hidden="true" />
                </button>
              </span>
            </header>
            <div className="ob-dbody" ref={bodyRef} key={mode === "toca" ? TOCA : (selected ?? "")}>
              {mode === "toca" ? (
                <TocaLista o={o} now={now} onSelect={onSelect} actOf={act} mandoOf={mandoOf} hot={hot} onHot={setHot} />
              ) : picked ? (
                <Picked p={picked} o={o} now={now} links={{ open: links.open, todo: links.door("todo") }} actOf={act} onSelect={onSelect} />
              ) : null}
            </div>
          </aside>
        </div>
      </div>
      {bottom?.(cosas)}
    </div>
    </EnHoja.Provider>
  );
};
