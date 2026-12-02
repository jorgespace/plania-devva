// PLA-I81 (PLA-IDEA40): a project's Panel, its entry. The project drawn as a circuit (circuito.tsx), the card of
// what is picked on the right, and the same Pedir bar at the foot as every other door. The list (Todo) is one door to
// the right and is not changed by this. Every thing on the circuit comes from the list's own read (lib/cosas.ts), so
// the Panel and the list never disagree; the rules are lib/circuito.ts.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type Decision, type OrgProject } from "@/lib/api";
import { LANE_STOPS, MAX_LANES, STOP_GROUPS, STOP_ROLE, TONOS, arrivalsOf, badStretches, circuitoOf, failingOf, fitCard, fitOf, fraseOf, integratedOf, liveStretches, place, publishedAt, runsNow, stopViews, teamRows, type Frase, type Outside, type Stop } from "@/lib/circuito";
import { ENTRY, type Tab } from "@/lib/corriente";
import { cosasOf, type Cosa, type Cosas } from "@/lib/cosas";
import { words } from "@/lib/i18n";
import { LOCALE } from "@/lib/locale";
import { PANEL } from "@/lib/panel-words";
import { ago } from "@/lib/time";
import { doorState, findings } from "@/lib/camino";
import type { CopiasRead } from "@/lib/cuarto";
import { useCamino } from "./camino-query";
import { Circuito, geoFor, useBox, type StopLabel } from "./circuito";
import { useFicha } from "./listas";
import { PanelFicha, RunsNow } from "./panel-ficha";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

/** A window too narrow or too short for the drawing (a phone, a small tablet, a phone on its side): the circuit is a
 *  list of stops there. Under 1024 px the box is under 640 px wide and the lanes no longer fit their stops. */
export const NARROW = "(max-width: 1023px), (max-height: 599px)";
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

export type PanelLinks = {
  /** A door of the project (the list, Hecho, Equipo, Máquinas, Despliegue). */
  door: (t: Tab) => string;
  /** Where a thing opens (its ficha, its step, its delivery), coming back to the Panel. */
  open: (c: Cosa) => string;
};

/** What changes in the project's own snapshot when a thing moves: the reads that the live stream does not refresh by
 *  itself (the ideas' stops, the steps done per day) are read again when it does. */
const markOf = (p: OrgProject): string =>
  [
    ...(p.pedidos ?? []).map((x) => `${x.key}:${x.stop}:${x.state ?? ""}`),
    ...(p.tablero?.initiatives ?? []).flatMap((i) => i.tickets.map((t) => `${t.key}:${t.etapa.etapa}`)),
    ...(p.tablero?.loose ?? []).map((t) => `${t.key}:${t.etapa.etapa}`),
    p.tablero?.loose_done ?? 0,
    p.tablero?.done_initiatives?.length ?? 0,
  ].join("|");

const fraseText = (title: string, f: Frase): { main: string; you: string; mute: string } => {
  const w = words(PANEL).frase;
  const head = f.main === "empty" ? w.empty(title) : f.main === "paused" ? w.paused(title) : f.main === "full" ? w.full(title, f.working) : f.main === "moving" ? w.moving(title, f.working) : w.still(title);
  // PLA-I82-1: say when the machine, not the project, holds work.
  const main = f.machine ? `${head} ${w.machine(f.machine.n, f.machine.short)}` : head;
  const you = f.you.kind === "delivery" ? w.youDelivery(f.you.n) : f.you.kind === "publish" ? w.youPublish : f.you.kind === "thing" ? w.you(f.you.n) : "";
  return { main, you, mute: you ? "" : f.main === "empty" ? w.emptyHint : w.clear };
};

/** Hecho, on the left: how much is done and the last days. */
const Hecho = ({ slug, cosas, to, left, top, compact = false }: { slug: string; cosas: Cosas; to: string; left?: number; top?: number; compact?: boolean }) => {
  const w = words(PANEL);
  const pulso = useQuery({ queryKey: ["panel-pulso", slug], queryFn: () => api.pulso(slug), staleTime: 60_000 });
  const ini = cosas.hecho.iniciativas.length;
  const loose = cosas.hecho.sueltos;
  const days = pulso.data?.days ?? [];
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <Link className="pn-blk pn-hecho" style={left === undefined ? { position: "static", textDecoration: "none" } : { left, top, whiteSpace: "nowrap", textDecoration: "none" }} to={to} data-control="panel-hecho">
      <span className="cor-label green">{w.done}</span>
      <span className="pn-big">{ini + loose}</span>
      <span className="pn-mu">{w.doneLoose(ini, loose)}</span>
      {days.length > 0 && !compact && (
        <>
          <span className="pn-bars" role="img" aria-label={w.doneAria(days.length)}>
            {days.map((d, i) => (
              <i key={d.day} className={cls(d.n > 0 && "on", d.n > 0 && i === days.length - 1 && "today")} style={d.n > 0 ? { height: Math.max(4, Math.round((26 * d.n) / max)) } : undefined} />
            ))}
          </span>
          <span className="pn-mu">{w.doneDays(pulso.data?.total ?? 0, days.length)}</span>
        </>
      )}
    </Link>
  );
};

export const Panel = ({
  p,
  decisions,
  companyPaused = false,
  now,
  timeZone,
  links,
  actOf,
  bottom,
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
}) => {
  const w = words(PANEL);
  const client = useQueryClient();
  const f = useFicha(p.slug);
  const cosas = useMemo(() => cosasOf({ p, decisions, ficha: f.data ?? null, companyPaused }), [p, decisions, f.data, companyPaused]);
  const c = useMemo(() => circuitoOf(cosas, decisions), [cosas, decisions]);
  const mark = markOf(p);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void client.invalidateQueries({ queryKey: ["company-ficha", p.slug] });
    void client.invalidateQueries({ queryKey: ["panel-pulso", p.slug] });
  }, [mark, p.slug, client]);

  const [picked, setPicked] = useState<Stop | null>(null);
  // Esc closes a stop's card first (back to «Te toca»); only then is it the page's (out of the project).
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      // Never while the owner types (a change request inside a row, the Pedir bar): Esc is that field's.
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      setPicked(null);
    };
    // Capture: this runs before the page's own Esc (which steps out of the project) and marks the key as used.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [picked]);
  const paused = p.paused || companyPaused;
  const [boxEl, boxRef] = useState<HTMLElement | null>(null);
  const box = useBox(boxEl);
  const geo = useMemo(() => geoFor(box, c.lanes.length), [box, c.lanes.length]);
  const { tokens } = useMemo(() => place(geo, c), [geo, c]);
  // A pause stops new starts, not a run that is finishing its step: what still runs is still shown.
  const live = useMemo(() => liveStretches(geo, c, p.team), [geo, c, p.team]);
  const bad = useMemo(() => badStretches(geo, c, p), [geo, c, p]);
  // PLA-I81-4: how long a run of each seat usually takes (the only thing the company read lacks for this).
  const usual = useQuery({ queryKey: ["panel-usual", p.slug], queryFn: () => api.panel(p.slug), staleTime: 5 * 60_000, retry: 0 });
  // PLA-I81-5: what the project's other doors already know (Despliegue, Máquinas). Each is its own read: one that
  // fails leaves its part unsaid and the rest of the Panel stays.
  const camino = useCamino(p.slug);
  const copias = useQuery<CopiasRead>({ queryKey: ["maq-copias", p.slug], queryFn: () => api.copias(p.slug), staleTime: 15_000, retry: 0 });
  const pruebas = useQuery({ queryKey: ["panel-pruebas", p.slug], queryFn: () => api.pruebas(p.slug), staleTime: 30_000, retry: 0 });
  const outside: Outside = useMemo(() => {
    const cam = camino.data;
    const env = cam ? (cam.plania.envs.find((e) => e.env === (cam.settings.release?.env ?? "prod")) ?? cam.plania.envs.find((e) => e.env === "prod")) : undefined;
    const last = pruebas.data?.last ?? null;
    return {
      // Only what the project said on purpose (it has no code yet); a copy that is not set up is Máquinas' to say.
      noCode: copias.data?.no_code || cam?.settings.no_code || undefined,
      integration: cam ? cam.config.model === "integ" : null,
      // PLA-I82-29 (guided test 4): a project that releases by branch has no deploy; its last Publicar is the release.
      published: cam ? publishedAt(cam, env) : undefined,
      tests: last || pruebas.data?.running ? { ok: last?.ok ?? true, passed: last?.passed ?? null, failed: last?.failed ?? null, at: pruebas.data?.running?.started_at ?? last!.ended_at, running: !!pruebas.data?.running } : null,
    };
  }, [camino.data, copias.data, pruebas.data]);
  const views = stopViews(p, c, now, undefined, outside);
  const failing = failingOf(p);
  const copyOf = (key: string) => copias.data?.copias.find((x) => x.kind === "iniciativa" && x.key === key) ?? null;
  // On a phone the card sits above the list of stops: bring it into view when a stop is picked.
  const cardRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (picked && narrow) cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);
  const local = copias.data?.copias.find((x) => x.kind === "inicio") ?? null;
  const isOn = (ph: string | undefined) => ph === "live" || ph === "running" || ph === "capturing";
  const runs = useMemo(() => runsNow(p, c, usual.data?.usual, now), [p, c, usual.data, now]);
  const team = teamRows(p, runs);
  const fit = fitCard(box.h, c.counts.toca, runs.length);
  // PLA-I81-6: a short or narrow box, and what is on its way to the owner.
  const shape = fitOf(box.w, box.h);
  const coming = useMemo(() => arrivalsOf(p, c, usual.data?.usual, now), [p, c, usual.data, now]);
  const narrow = useNarrow();
  const frase = fraseOf(p, c, companyPaused);
  const tx = fraseText(p.title, frase);
  const { inner } = geo;
  const time = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(now));

  const label = (s: Stop): StopLabel => {
    const v = views[s];
    const seats = v.seats > 0 && s !== "pruebas" ? Array.from({ length: Math.min(v.seats, 3) }, (_, i) => <span key={i} className={cls("pn-st", i < v.lit && "on")} aria-hidden />) : null;
    return {
      count: v.n,
      countTone: v.tone === "toca" ? "toca" : undefined,
      state: v.state ? (
        <span className={cls("e", v.state.tone === "toca" && "pn-am", v.state.tone === "vivo" && "pn-wh", v.state.tone === "ok" && "pn-gr", v.state.tone === "bad" && "pn-rd", v.state.tone === "mute" && "pn-mu")}>
          {v.state.tone === "toca" && <span className="pn-dot toca" aria-hidden />}
          {v.state.tone === "vivo" && <span className="pn-st on" aria-hidden />}
          {v.state.tone === "ok" && <span className="pn-dot" aria-hidden />}
          {v.state.tone === "bad" && <span className="pn-dot bad" aria-hidden />}
          {v.state.text}
        </span>
      ) : undefined,
      line: v.line ? (
        <span className={cls("pn-ln", v.lit > 0 && "pn-wh")}>
          {seats}
          {v.line}
        </span>
      ) : undefined,
    };
  };
  const ring = Object.fromEntries(Object.entries(views).map(([s, v]) => [s, v.tone])) as Record<Stop, "" | "vivo" | "toca" | "ok" | "bad">;
  ring.hecho = "ok";

  const valve = c.at.valvula;
  const order = valve.filter((x) => x.tono === "toca").length;
  const quiet = valve.filter((x) => x.tono === "quieto").length;
  const obra = [...c.lanes, ...c.at.obra.filter((x) => x.lane === null)].slice(0, MAX_LANES);
  // What stands at Construcción and is not named in its block (loose steps beside three lanes, a long line).
  const obraRest = c.at.obra.filter((x) => !obra.includes(x)).length;
  const laneN = geo.lanes.length;

  const card = (
    <PanelFicha
          c={c}
          picked={picked}
          onBack={() => setPicked(null)}
          links={links}
          rows={fit.toca}
          actOf={actOf ? (x, primary) => actOf(x, primary && !paused, cosas) : undefined}
          extra={(s) => {
            if (s === "obra")
              return (
                <div data-carriles={c.lanes.length}>
                  {outside.noCode && <p className="pn-mu">{w.noCode}: {w.noCodeLine}.</p>}
                  {c.lanes.map((f) => {
                    const cp = copyOf(f.cosa.key);
                    const r = runs.find((x) => p.tablero?.initiatives.find((i) => i.key === f.cosa.key)?.tickets.some((tk) => tk.key === p.team.find((m) => m.agent === x.agent)?.now?.ticket));
                    return (
                      <div key={f.key} className="pn-kv" data-carril={f.lane! + 1}>
                        <span>
                          {w.lane(f.lane! + 1)} · {r ? `${r.seat} · ${w.minutes(r.minutes)}` : cp ? (isOn(cp.phase) ? w.copyOn : w.copyOff) : w.copyNone}
                        </span>
                        {cp?.url && isOn(cp.phase) ? (
                          <a className="pn-link pn-tall" href={cp.url} target="_blank" rel="noreferrer" data-control="panel-copia">
                            {w.openCopy}
                          </a>
                        ) : (
                          <span className="cor-ellipsis">{f.title}</span>
                        )}
                      </div>
                    );
                  })}
                  <div className="pn-kv">
                    <span>{w.building(c.lanes.length + c.lanesOver)}</span>
                    <span>{c.lanesOver > 0 ? w.drawn(MAX_LANES) : local ? `${w.localCopy} · ${isOn(local.phase) ? w.on : w.off}` : ""}</span>
                  </div>
                </div>
              );
            if (s === "pruebas")
              return (
                <div data-revisiones>
                  {failing.slice(0, 3).map((x) => (
                    <div key={x.key} className="pn-kv">
                      <span className="pn-rd">{w.fails}</span>
                      <span className="cor-ellipsis">{x.title}</span>
                    </div>
                  ))}
                  {pruebas.isError && <p className="pn-mu">{w.readError}</p>}
                  {pruebas.data?.last && (
                    <>
                      <div className="pn-kv">
                        <span>{w.checks}</span>
                        <span className={pruebas.data.last.ok ? "pn-gr" : "pn-rd"}>
                          {(pruebas.data.last.passed ?? 0) + (pruebas.data.last.failed ?? 0) > 0
                            ? w.testsOf(pruebas.data.last.passed ?? 0, (pruebas.data.last.passed ?? 0) + (pruebas.data.last.failed ?? 0), ago(pruebas.data.last.ended_at, now))
                            : ago(pruebas.data.last.ended_at, now)}
                        </span>
                      </div>
                      {pruebas.data.last.steps.slice(0, 6).map((st) => (
                        <div key={st.name} className="pn-kv">
                          <span>{st.name}</span>
                          <span className={st.ok ? "pn-gr" : "pn-rd"}>{st.ok ? w.passes : w.fails}</span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              );
            if (s === "integracion" || s === "publicar" || s === "produccion") {
              const door = camino.data ? doorState(findings(camino.data, new Date(now))) : null;
              return (
                <div data-despliegue>
                  {camino.isError && <p className="pn-mu">{w.readError}</p>}
                  <div className="pn-kv">
                    <span>{w.aheadOfProd}</span>
                    <span>{outside.integration === false ? w.noIntegration : w.ahead(integratedOf(p))}</span>
                  </div>
                  {outside.published !== undefined && (
                    <div className="pn-kv">
                      <span>{w.lastPublished}</span>
                      <span>{outside.published ? ago(outside.published, now) : w.never}</span>
                    </div>
                  )}
                  {door && (
                    <div className="pn-kv">
                      <span>{w.deployDoor}</span>
                      <span>{door.text.toLocaleLowerCase(LOCALE)}</span>
                    </div>
                  )}
                </div>
              );
            }
            const role = STOP_ROLE[s];
            const seats = role ? p.team.filter((m) => m.role === role) : [];
            if (seats.length === 0) return null;
            const secs = usual.data?.usual.find((u) => u.role === role)?.seconds ?? null;
            return (
              <div data-puestos={s}>
                {seats.map((m) => {
                  const r = runs.find((x) => x.agent === m.agent);
                  return (
                    <div key={m.agent} className="pn-kv">
                      <span>{r?.seat ?? team.find((x) => x.role === role)?.name}</span>
                      <span className={cls(r && "pn-wh")}>{r ? w.seatWorks(w.minutes(r.minutes)) : m.state === "paused" ? w.teamPaused : w.seatFree}</span>
                    </div>
                  );
                })}
                {secs !== null && (
                  <div className="pn-kv">
                    <span>{w.stops[s]}</span>
                    <span>{w.usual(w.minutes(Math.max(1, Math.round(secs / 60))))}</span>
                  </div>
                )}
              </div>
            );
          }}
        >
          <RunsNow runs={runs} max={fit.runs} moreTo={links.door("equipo")} />
        </PanelFicha>
  );

  // PLA-I81-6: on a phone the drawing does not fit; the order of the stops does. The circuit unrolled into one list,
  // what waits on the owner first.
  if (narrow)
    return (
      <div className="pn pn-phone" role="group" data-panel={p.slug} data-layout="lista" aria-label={w.aria(p.title)}>
        <div className="pn-scroll">
          <div className="pn-row">
            <span className={cls("pn-pill", paused ? "off" : frase.you.n ? "toca" : "ok")} data-pill>
              {!paused && <span className={cls("pn-dot", frase.you.n > 0 && "toca")} aria-hidden />}
              {paused ? w.pillPaused : frase.you.n ? w.pillYou(frase.you.n) : w.pillClear}
            </span>
          </div>
          <p className="pn-frase" data-frase>
            {tx.main} {tx.you && <em>{tx.you}</em>}
            {tx.mute && <i>{tx.mute}</i>}
          </p>
          <div ref={cardRef} aria-live="polite">
            {card}
          </div>
          <nav className="pn-stops" aria-label={w.stopsList}>
            {STOP_GROUPS.map((g) => (
              <div key={g.id} role="group" aria-label={w.groups[g.id]}>
                <span className="cor-label pn-grp">{w.groups[g.id]}</span>
                {g.stops.map((s) => {
                  const v = views[s];
                  const tone = v.state?.tone === "mute" ? "" : (v.state?.tone ?? v.tone);
                  return (
                    <button key={s} type="button" className="pn-stoprow" aria-pressed={picked === s} onClick={() => setPicked((x) => (x === s ? null : s))} data-stop={s}>
                      <span className={cls("pn-stp", v.tone)} aria-hidden />
                      <b>
                        {w.stops[s]}
                        {v.n > 0 && <span className={cls("pn-n", v.tone === "toca" && "toca")}>{v.n}</span>}
                      </b>
                      <span className={cls("pn-stoprow-s", tone === "toca" && "pn-am", tone === "vivo" && "pn-wh", tone === "ok" && "pn-gr", tone === "bad" && "pn-rd")}>{v.state?.text ?? v.line}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <Hecho slug={p.slug} cosas={cosas} to={links.door("hecho")} />
        </div>
        {bottom?.(cosas)}
      </div>
    );

  return (
    <div className="pn" role="group" data-panel={p.slug} aria-label={w.aria(p.title)}>
      <div className="pn-mid">
        <Circuito
          geo={geo}
          boxRef={boxRef}
          paused={paused}
          widths={shape}
          compact={shape.compact}
          label={label}
          ring={ring}
          picked={picked}
          onPick={(s) => setPicked((x) => (x === s ? null : s))}
          mid={
            <>
          <button type="button" className="pn-blk r" style={{ right: geo.w - inner.right + (laneN ? 56 : 22), top: inner.top + 30 }} aria-pressed={picked === "valvula"} onClick={() => setPicked((x) => (x === "valvula" ? null : "valvula"))} data-stop="valvula">
            <span className="cor-label">{w.stops.valvula}</span>
            <b className={cls(order > 0 && "pn-am")}>{w.order(order)}</b>
            <span className="pn-mu">{quiet ? w.quiet(quiet) : w.quietNone}</span>
          </button>
          <button type="button" className="pn-blk r" style={{ right: geo.w - inner.right + (laneN ? 56 : 22), top: geo.at.obra[1] - 55, gap: 5, width: geo.w * (laneN ? 0.17 : 0.2) }} aria-pressed={picked === "obra"} onClick={() => setPicked((x) => (x === "obra" ? null : "obra"))} data-stop="obra">
            <span className="cor-label violet">
              {w.stops.obra}
              {obraRest > 0 ? ` ${w.moreHere(obraRest)}` : ""}
            </span>
            {obra.length === 0 && <span className="pn-mu">{views.obra.state?.text ?? views.obra.line}</span>}
            {obra.map((x) => (
              <span key={x.key} className="pn-cl">
                <b>
                  {x.lane !== null && (
                    <span className="k" aria-hidden>
                      {x.lane + 1}
                    </span>
                  )}
                  <span className="cor-ellipsis">{x.title}</span>
                </b>
                <span className={cls(x.tono === "toca" && "pn-am", x.tono === "vivo" && "pn-wh", (x.tono === "fila" || x.tono === "quieto") && "pn-mu")}>
                  {x.cosa.cap.toLocaleLowerCase(LOCALE)}
                  {x.tono === "vivo" && <span className="pn-st on" aria-hidden />}
                </span>
              </span>
            ))}
            {local && (
              <span className="pn-cl pn-local" data-copia-local={local.phase}>
                <span className="pn-mu">
                  {w.localCopy} · {isOn(local.phase) ? w.on : w.off}
                  <span className={cls("pn-dot", !isOn(local.phase) && "off")} aria-hidden />
                </span>
              </span>
            )}
          </button>
            </>
          }
          under={
            <>
              {live.map((d, i) => (
                <path key={i} className="live" d={d} />
              ))}
              {bad.map((d, i) => (
                <g key={`b${i}`} data-falla>
                  <path className="cut" d={d} />
                  <path className="bad" d={d} />
                </g>
              ))}
            </>
          }
          over={
            <>
              {laneN > 0 &&
                LANE_STOPS.map((s) => {
                  const a = geo.laneAt[0]![s];
                  const b = geo.laneAt[laneN - 1]![s];
                  const m = geo.at[s];
                  const upright = s !== "obra";
                  const span = Math.abs(upright ? m[1] - b[1] : m[0] - b[0]) + 15;
                  return (
                    <span
                      key={s}
                      className={cls("pn-stn", views[s].tone, picked === s && "sel")}
                      style={{ left: upright ? a[0] : (m[0] + b[0]) / 2, top: upright ? (m[1] + b[1]) / 2 : a[1], width: upright ? 15 : span, height: upright ? span : 15 }}
                      aria-hidden
                      data-ring={s}
                    />
                  );
                })}
              {Array.from({ length: laneN }, (_, k) => (
                <span key={`n${k}`} className="pn-lnn" style={{ left: geo.laneAt[k]!.obra[0], top: geo.laneAt[k]!.obra[1] - 27 }} aria-hidden>
                  {k + 1}
                </span>
              ))}
              {tokens.map((t) => (
                <span key={t.key} className={cls("pn-tok", t.tono)} style={{ left: t.x, top: t.y }} aria-hidden data-token={t.key} data-at={t.stop} />
              ))}
            </>
          }
        >
          <div className="pn-blk" style={{ left: inner.left + 22, top: geo.tu[1] - 22, padding: "2px 4px", gap: 0 }}>
            <b>{w.tu}</b>
            <span className="pn-mu">{w.tuLine}</span>
          </div>
          <div className="pn-blk pn-coming" style={{ left: inner.left + 22, top: geo.tu[1] + 20, width: geo.w * 0.25 - inner.left - 30, padding: "2px 4px", gap: 2 }} data-vienen={coming.list.length}>
            <span className="cor-label">{w.coming}</span>
            {coming.list.slice(0, shape.compact ? 2 : 3).map((a) => (
              <span key={a.key} className="pn-arr">
                <span className="t">{w.approx(w.minutes(a.minutes))}</span>
                <span className="cor-ellipsis">{a.kind === "delivery" ? (a.lane !== null ? w.arrival.deliveryLane(a.lane + 1) : w.arrival.delivery) : a.kind === "order" ? w.arrival.order : w.arrival.publish}</span>
              </span>
            ))}
            {coming.list.length === 0 && <span className="pn-mu">{coming.known || runs.length === 0 ? w.comingNone : w.comingUnknown}</span>}
          </div>
          <Hecho slug={p.slug} cosas={cosas} to={links.door("hecho")} left={inner.left + 18} top={geo.at.hecho[1] - (shape.compact ? 38 : 62)} compact={shape.compact} />

          <div className="pn-mid-box" style={{ left: geo.w * 0.25, width: geo.w * 0.48, top: inner.top + 23 }} data-panel-centre>
            <div className="pn-row">
              <span className={cls("pn-pill", paused ? "off" : frase.you.n ? "toca" : "ok")} data-pill>
                {!paused && <span className={cls("pn-dot", frase.you.n > 0 && "toca")} aria-hidden />}
                {paused ? w.pillPaused : frase.you.n ? w.pillYou(frase.you.n) : w.pillClear}
              </span>
              {frase.working > 0 && (
                <span className="pn-pill vivo">
                  <span className="pn-st on" aria-hidden />
                  {w.working(frase.working)}
                </span>
              )}
              {shape.clock && (
                <span className="cor-label" style={{ marginLeft: "auto" }}>
                  {w.at(time)}
                </span>
              )}
            </div>
            <p className="pn-frase" data-frase>
              {tx.main} {tx.you && <em>{tx.you}</em>}
              {tx.mute && <i>{tx.mute}</i>}
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
              <div className="pn-between">
                <span className="cor-label" style={{ color: "var(--cor-text)" }} data-abiertas={c.counts.total}>
                  {w.open(c.counts.total)}
                </span>
                <Link className="cor-label pn-vi" to={links.door("todo")} data-control="panel-todo">
                  {w.seeInTodo}
                </Link>
              </div>
              {c.counts.total > 0 && (
                <>
                  <div className="pn-segs" role="img" aria-label={w.segsAria(c.counts.total, c.counts.toca, c.counts.vivo, c.counts.fila, c.counts.quieto)}>
                    {TONOS.flatMap((t) => Array.from({ length: c.counts[t] }, (_, i) => <i key={`${t}${i}`} className={t} />))}
                  </div>
                  <div className="pn-leg">
                    {TONOS.map((t) => (
                      <span key={t}>
                        <i className={t} />
                        {w.legend[t](c.counts[t])}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
            {team.length > 0 && !shape.compact && (
              <div className="pn-team" data-equipo>
                <div className="pn-between" style={{ marginBottom: 3 }}>
                  <span className="cor-label">{w.teamNow}</span>
                  <span className="cor-label">{w.teamHint}</span>
                </div>
                {team.slice(0, 5).map((r) => (
                  <div key={r.role} className="pn-seat" data-seat={r.role}>
                    <span className="cor-ellipsis">{r.name}</span>
                    <span className="pn-gs" aria-hidden>
                      {r.seats.slice(0, 4).map((s) => (
                        <span key={s.agent} className={cls("pn-gb", s.working && "on", s.working && s.progress === null && "open")}>
                          <i style={{ width: s.working && s.progress !== null ? `${Math.round(s.progress * 100)}%` : s.working ? "100%" : 0 }} />
                        </span>
                      ))}
                    </span>
                    <span className={cls(r.working > 0 && "pn-wh")}>
                      {r.working > 0 && <span className="pn-st on" aria-hidden />}
                      {r.paused ? w.teamPaused : r.working > 0 ? w.teamOf(r.working, r.seats.length) : w.teamFree(r.seats.length)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

        </Circuito>
        {card}
      </div>
      {bottom?.(cosas)}
    </div>
  );
};
