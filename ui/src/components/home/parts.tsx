// Inicio's pieces around the city, in the night look (board Inicio): La máquina as a card of labelled rows beside the
// city, and the projects as a row of glass tiles under it. Styles: barra-inicio.css (in-).
import { AnimatePresence, motion, useReducedMotion, type TargetAndTransition } from "motion/react";
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { Ico } from "@/components/noche-ico";
import { ProjectMark, projectGradient } from "@/components/plania-mark";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import type { LiveServer, Tile } from "@/lib/home";
import type { Tone } from "@/lib/status";
import { avisosMaquina } from "@/lib/avisos-maquina";
import { ago } from "@/lib/time";
import type { Machine } from "@/lib/types";
import { cn } from "@/lib/utils";
import { words } from "@/lib/i18n";
import { HOME_PARTS } from "@/lib/home-pieces-words";
import { Cifra } from "./cifra";

/** Text that crossfades when `clave` changes; still on first paint. Reduced motion: no blur. */
function Cambia({ clave, children }: { clave: string; children: ReactNode }) {
  const reducido = useReducedMotion() ?? false;
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={clave}
        className="block"
        initial={{ opacity: 0, filter: reducido ? "none" : `blur(${motionTokens.blur.subtle}px)` }}
        animate={{ opacity: 1, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
        exit={{ opacity: 0, transition: { duration: motionTokens.duration.exit, ease: [...motionTokens.ease.standard] } }}
        transition={{ duration: motionTokens.duration.standard, ease: [...motionTokens.ease.enter] }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}

function fmtKb(kb: number) {
  const gb = kb / 1024 / 1024;
  return gb >= 1 ? `${gb.toFixed(gb >= 10 ? 0 : 1)} GB` : `${Math.round(kb / 1024)} MB`;
}

// A tile's state as a chip in its own colour: violet moves, amber waits on the owner, green is done, grey is quiet.
const TONO: Record<Tone, string> = { now: "mueve", owner: "toca", done: "hecho", blocked: "parado", review: "toca", ready: "quieto", pending: "quieto", idle: "quieto" };

/** The project's own colour, for its tile's bar: the first stop of its logo's gradient. */
const colorDe = (slug: string) => projectGradient(slug)[0];

// One project (board Inicio, Proyectos): its mark, its name and the way in; how much is left; the tasks' bar in its own
// colour; then the count of tasks done and the chips for its state and what needs a look. Live ports and prod close it
// in the caption's grey. A line with nothing to say is left out: an empty space is the all-clear.
function TileCard({ t, puertos }: { t: Tile; puertos: LiveServer[] }) {
  const w = words(HOME_PARTS);
  const pct = t.progress.total === 0 ? 0 : t.progress.closed / t.progress.total;
  const allDone = t.left.initiatives === 0 && t.left.tickets === 0;
  // What needs a look, most urgent first. Decisions carry the owner's colour; the rest are quiet chips.
  const signals = [
    t.waiting > 0 && { kind: "decisiones", text: w.decisions(t.waiting), cls: "toca" },
    t.orden > 0 && { kind: "orden", text: w.toSort(t.orden), cls: "orden", title: w.toSortTitle },
    t.onHold > 0 && { kind: "pausa", text: w.paused(t.onHold), cls: "quieto" },
  ].filter((x): x is { kind: string; text: string; cls: string; title?: string } => Boolean(x));
  const reducido = useReducedMotion() ?? false;
  const entra: TargetAndTransition = reducido ? { opacity: 0 } : { opacity: 0, scale: 0.9 };
  const queda: TargetAndTransition = { opacity: 1, scale: 1, transition: { duration: motionTokens.duration.standard, ease: [...motionTokens.ease.enter] } };
  const sale: TargetAndTransition = reducido ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, scale: 0.9, transition: { duration: motionTokens.duration.exit, ease: [...motionTokens.ease.standard] } };
  return (
    <Link to={`/p/${t.slug}`} className="in-card in-tile" data-tile={t.slug}>
      <span className="in-tile-cabeza">
        <ProjectMark slug={t.slug} name={t.title} className="in-marca" />
        <b className="in-tile-nombre">{t.title}</b>
        <Ico name="next" size={15} className="in-chevron" />
      </span>

      {/* The number that matters: initiatives left, then the tasks' bar. Both move only when they change. */}
      <span className="in-tile-linea">
        {allDone ? (
          w.allDone
        ) : (
          <>
            <Cifra value={t.left.initiatives} /> {w.initiativesLeft(t.left.initiatives)}
          </>
        )}
      </span>
      {t.progress.total > 0 && (
        <span className="in-barra" role="img" aria-label={w.tasksDone(t.progress.closed, t.progress.total)}>
          <span style={{ transform: `scaleX(${pct})`, background: colorDe(t.slug) } as CSSProperties} />
        </span>
      )}

      {/* The count of tasks done, then the chips: the state, and what needs a look, folding in and out (200ms in, 140ms
          out); a count that changes crossfades in place. Each chip is keyed by its kind, never by its words. */}
      <span className="in-tile-pie">
        {t.progress.total > 0 ? <span className="in-tile-hechas">{w.tasksDone(t.progress.closed, t.progress.total)}</span> : null}
        <span className="flex-1" />
        <span className={cn("in-chip", TONO[t.state.tone])} data-estado={t.rank}>
          <i aria-hidden />
          <Cambia clave={t.state.word}>{t.state.word}</Cambia>
        </span>
        <AnimatePresence initial={false}>
          {signals.map((s) => (
            <motion.span key={s.kind} className={cn("in-chip", s.cls)} title={s.title} initial={entra} animate={queda} exit={sale} data-signal={s.kind}>
              <i aria-hidden />
              <Cambia clave={s.text}>{s.text}</Cambia>
            </motion.span>
          ))}
        </AnimatePresence>
      </span>

      {/* Its live ports here on the machine, then prod in plain words: when it last got code and what it still lacks. */}
      <span className="in-tile-prod">
        <PuertosTile puertos={puertos} />
        <span>{t.deploy.text}</span>
        {t.deploy.lag && <span className="lag">{t.deploy.lag}</span>}
      </span>
    </Link>
  );
}

/** A tile's live ports: the first one, and how many more (the machine page lists them all). */
function PuertosTile({ puertos }: { puertos: LiveServer[] }) {
  const w = words(HOME_PARTS);
  const [primero, ...resto] = puertos;
  if (!primero) return null;
  return (
    <span className="in-puerto" title={puertos.map((s) => s.port).join(", ")}>
      <i aria-hidden />
      <span className="font-mono tabular-nums">{w.port(primero.port, primero.up)}</span>
      {resto.length > 0 && <span>{w.morePorts(resto.length)}</span>}
    </span>
  );
}

// La máquina (board Inicio): what this machine runs, as labelled rows. The live ports (with their project and how long
// they have been up), the databases and the worktrees on disk, and what the last Orden review found; the way in at the
// foot carries the count of warnings. A row with nothing to say is left out.
export function LaMaquina({ machine, servers, cifras, nowMs }: { machine: Machine | undefined; servers: LiveServer[]; cifras: boolean; nowMs: number }) {
  const w = words(HOME_PARTS);
  const t = machine?.totals;
  // Each problem once: an orphan or stale row with no project is also a finding, and is not counted twice.
  const avisos = machine && t ? avisosMaquina(machine) : null;
  const warn = avisos?.total ?? 0;
  const seen = machine?.items.reduce((m, it) => (it.last_seen_at && it.last_seen_at > m ? it.last_seen_at : m), "") ?? "";
  const orden = avisos
    ? [avisos.hallazgos > 0 && w.findings(avisos.hallazgos), avisos.orphan > 0 && w.orphan(avisos.orphan), avisos.stale > 0 && w.stale(avisos.stale)].filter(Boolean).join(" · ")
    : "";
  return (
    <section id="la-mac" aria-labelledby="la-mac-titulo" className="in-card in-maquina" data-maquina>
      <div className="in-card-cabeza">
        <h2 id="la-mac-titulo" className="in-h3">{w.machine}</h2>
        <span className="flex-1" />
        {seen && <span className="in-visto">{w.seen(ago(seen, nowMs))}</span>}
      </div>
      <dl className="in-filas">
        <div className="in-fila" data-fila="puertos">
          <dt>{w.ports}</dt>
          <dd>
            {servers.length === 0
              ? w.noPorts
              : // PLA-371: the comma sits outside the no-wrap span, so the list wraps between ports and stays in the card.
                servers.map((s, n) => (
                  <Fragment key={`${s.owner}/${s.port}`}>
                    {n > 0 ? ", " : ""}
                    <span className="whitespace-nowrap">
                      <span className="tabular-nums">{s.port}</span> · {s.owner}{s.up ? ` · ${s.up}` : ""}
                    </span>
                  </Fragment>
                ))}
          </dd>
        </div>
        {cifras && t ? (
          <div className="in-fila" data-fila="bases">
            <dt>{w.bases}</dt>
            <dd>
              <Cifra value={t.databases} /> {w.databases} · <Cifra value={fmtKb(t.worktree_kb)} /> {w.inWorktrees}
            </dd>
          </div>
        ) : null}
        {orden ? (
          <div className="in-fila" data-fila="orden" role="status" title={avisos?.primero?.detail} data-aviso-maquina>
            <dt>{w.orden}</dt>
            <dd>
              <Cambia clave={orden}>{orden}</Cambia>
            </dd>
          </div>
        ) : null}
      </dl>
      <Link to="/machine" className="in-enlace">
        {warn > 0 ? w.seeMachineWarnings(warn) : w.seeMachine}
      </Link>
    </section>
  );
}

// The projects (board Inicio): a kicker and one tile each, the tiles in the order the page ranks them. Motion: a project
// that changes rank glides to its new place (a spring, no bounce); one added or gone fades and scales from 0.97.
export function Proyectos({ tiles, servers }: { tiles: Tile[]; servers: LiveServer[] }) {
  const w = words(HOME_PARTS);
  const reducido = useReducedMotion() ?? false;
  const porProyecto = new Map<string, LiveServer[]>();
  for (const s of servers) if (s.slug) porProyecto.set(s.slug, [...(porProyecto.get(s.slug) ?? []), s]);
  return (
    <section aria-labelledby="proyectos-titulo" className="in-proyectos" data-proyectos>
      <h2 id="proyectos-titulo" className="in-kicker">
        {w.projects}
      </h2>
      <ul className="in-tiles">
        <AnimatePresence initial={false}>
          {tiles.map((x) => (
            <motion.li
              key={x.slug}
              layout={reducido ? false : "position"}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: motionTokens.duration.exit } }}
              transition={{ ...motionTokens.spring.smooth, opacity: { duration: motionTokens.duration.standard } }}
              className="min-w-0"
            >
              <TileCard t={x} puertos={porProyecto.get(x.slug) ?? []} />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}

/** The line under the greeting: how the projects go, one count per state in the tiles' order (board Inicio). */
export function resumenProyectos(tiles: Tile[]): string {
  const w = words(HOME_PARTS);
  const porRango = (r: number) => tiles.filter((x) => x.rank === r).length;
  return [w.moving, w.waiting, w.still, w.paused, w.upToDate]
    .map((f, r) => porRango(r) > 0 && f(porRango(r)))
    .filter(Boolean)
    .join(" · ");
}
