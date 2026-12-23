// PLA-I62: La corriente, Compañía redesigned (PLA-IDEA25), served at /ceo (pages/ceo.tsx moves the building's old
// addresses here first). Data and calls are the ones /ceo uses (GET /api/company, GET /api/projects and friends); only the
// drawing is new. The address (lib/corriente.ts) says which screen shows.
// Keys (inside a project): ↑ ↓ change project; E Equipo, M Máquinas (and back to the list); Esc steps out
// (what is open, then the door, then the project back to the stream). PLA-I81-1: the Panel is the project's entry and
// the list (Todo) one door to its right; 1-7 (the retired tabs) do nothing.
import { refreshAfter } from "@/lib/refresco";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { keepRead, lastRead } from "@/lib/last-read";
import type { StreamSummary } from "@/lib/types";
import { useCorrienteActs, SLEEPY } from "@/components/corriente/acts";
import { MoveButton, PLAN_ASK, type AhoraLinks } from "@/components/corriente/ahora";
import { Entrega } from "@/components/corriente/entrega";
import { TeToca } from "@/components/corriente/tetoca";
import { Pedir } from "@/components/corriente/pedir";
import { pedirInitial } from "@/lib/pedir-picker";
import { BriefPlace, useBriefToca } from "@/components/corriente/brief";
import { type BoardLinks } from "@/components/corriente/tablero";
import { PasoFicha } from "@/components/corriente/paso-ficha";
import { DudaFicha } from "@/components/corriente/ficha-duda";
import { vecinos } from "@/lib/ficha-suelto";
import { AquiDecision, answerHref } from "@/components/corriente/aqui";
import { PasoEnSuIniciativa } from "@/components/corriente/ficha-paso";
import { PARTE } from "@/lib/ficha-paso";
import { Equipo, EquipoNav, type EquipoLinks } from "@/components/corriente/equipo";
import { fichaTabOf } from "@/components/corriente/agente";
import { TiendaPage } from "@/components/corriente/tienda";
import { TraerPage } from "@/components/corriente/traer";
import { AdoptarPage, CompaniaPage, EquiposPage } from "@/components/corriente/equipos";
import { RevisionesPage } from "@/components/corriente/revisiones";
import { Idea } from "@/components/corriente/idea";
import { Prs, useAbiertas } from "@/components/corriente/listas";
import type { FichaLinks } from "@/components/corriente/ficha";
import { Motores } from "@/components/corriente/motores";
import { Maquinas } from "@/components/corriente/maquinas";
import { DocHoja, Meta, NuevoProyecto, Pausar, Publicar, Reanudar, type HojaKind } from "@/components/corriente/hojas";
import { BorrarProyecto } from "@/components/corriente/hoja-borrar";
import { pausaDe, pausasWords } from "@/lib/pausas";
import { listedProjects } from "@/lib/proyectos-visibles";
import type { PendLinks } from "@/components/corriente/pendiente";
import { Head } from "@/components/corriente/header";
import { CnLoading, CnReadError, CnState } from "@/components/corriente/cn-states";
import { CnIcon } from "@/components/corriente/cn-icons";
import { Btn, NotYet, ReadError } from "@/components/corriente/parts";
import { PedirBar } from "@/components/corriente/pedir-bar";
import { PedirFlota } from "@/components/corriente/pedir-flota";
import type { PedirAqui } from "@/lib/pedir-aqui";
import { Piezas } from "@/components/corriente/piezas";
import { ProjectBar } from "@/components/corriente/strip";
import { Stream, YouAction, type StreamLinks } from "@/components/corriente/stream";
import { Cabeza, Todo, nudgeWhy, type TodoLinks } from "@/components/corriente/todo";
import { Panel } from "@/components/corriente/panel";
import { PasoLado } from "@/components/corriente/lado";
import { cosaOfPaso } from "@/lib/lado";
import { CARRIED, Palanca, type PalancaLinks } from "@/components/corriente/palanca";
import { HechoView } from "@/components/corriente/hecho";
import { DocLector } from "@/components/corriente/docs-proyecto";
import { thingVer } from "@/lib/docs-proyecto";
import { Camino } from "@/components/corriente/camino";
import { Ajustes } from "@/components/corriente/ajustes";
import { Marca } from "@/components/corriente/marca";
import { Mapa } from "@/components/corriente/mapa";
import { cosasOf } from "@/lib/cosas";
import { teamWord } from "@/lib/barra";
import { nowLine } from "@/lib/edificio";
import { ApiError, api, type Decision, type OrgCompany, type OrgProject } from "@/lib/api";
import { ENTRY, OLD_TAB, atOf, hrefOf, isBuilt, legacyHref, linkTo, pasoAt, pedirFlotaShows, tabName, verParam, type AskInput, type At, type Tab } from "@/lib/corriente";
import { lanesOf } from "@/lib/corriente-stream";
import { todosOf, type TodoItem } from "@/lib/todos";
import { TODOS_WORDS } from "@/lib/todos-words";
import { pending } from "@/lib/v2";
import { useMinute } from "@/lib/use-minute";
import { words } from "@/lib/i18n";
import { CORRIENTE_PAGE } from "@/lib/corriente-page-words";
import { Mando, MandoBarra } from "@/components/corriente/mando";
import type { Cosa, Tipo } from "@/lib/cosas";
import { PeState } from "@/components/corriente/pe-parts";
import { caminoWords } from "@/lib/camino";

// PLA-I80-1: the rows that are one item (an idea, an initiative, a loose step) carry El mando.
const MANDO_TIPOS: ReadonlySet<Tipo> = new Set<Tipo>(["pedido", "idea", "iniciativa", "suelto"]);

const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || !!t.closest("[role=dialog]"));

/** The sheet the address opens: ?hoja=<kind>[:<slug>] (?nuevo, the building's link, is Nuevo proyecto too). */
export function hojaOf(search: string): { kind: HojaKind; slug: string | null } | null {
  const q = new URLSearchParams(search);
  if (q.has("nuevo")) return { kind: "nuevo", slug: null };
  const raw = q.get("hoja");
  if (!raw) return null;
  const [kind, slug] = raw.split(":") as [string, string | undefined];
  return (["nuevo", "pausar", "reanudar", "publicar", "meta", "borrar"] as const).includes(kind as HojaKind) ? { kind: kind as HojaKind, slug: slug || q.get("proyecto") } : null;
}

/** Esc from where the address is: what a tab has open, then the tab, then the project. */
export function escFrom(at: At): Partial<At> {
  if (!at.slug) return { view: "corriente" };
  if (at.ver) return { slug: at.slug, tab: at.tab };
  // PLA-I3-5: the step's panel closes first; the list stays.
  if (at.paso) return { slug: at.slug, tab: at.tab };
  // A door steps back to the Panel (Motores to Equipo, where it opens from); the Panel back to the stream.
  if (at.tab === "motores") return { slug: at.slug, tab: "equipo" };
  if (at.tab !== ENTRY) return { slug: at.slug };
  return { view: "corriente" };
}

const LAST_READ_MS = 30 * 60_000;
const keepIt =
  (key: string) =>
  <T,>(data: T): T => (keepRead(key, data), data);

export const CorrientePage = () => {
  const w = words(CORRIENTE_PAGE);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const at = atOf(location.search);
  const now = useMinute();
  const acts = useCorrienteActs();
  // PLA-74: the last read paints at once while the fresh one loads.
  const comp = useQuery({ queryKey: ["company"], queryFn: () => api.company().then(keepIt("company")), staleTime: 10_000, refetchInterval: 20_000, placeholderData: () => lastRead<OrgCompany>("company", LAST_READ_MS) });
  // The ideas with their stage and the tickets with their status (Inicio's read): the stream's dots and the totals.
  // PLA-74: the slim read; the full one (1.3 MB, up to 7 s) is Inicio's.
  const summaries = useQuery({ queryKey: ["projects", "stream"], queryFn: () => api.projectsStream().then(keepIt("stream")), staleTime: 15_000, refetchInterval: 30_000, placeholderData: () => lastRead<StreamSummary[]>("stream", LAST_READ_MS) });
  const company = comp.data;
  const timeZone = company?.week.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const decisions = useMemo(() => acts.decisions.withActed(company?.decisions ?? []), [company, acts.decisions]);
  const paused = !!company?.company.paused;
  const refresh = acts.refresh;
  const briefToca = useBriefToca();

  const [resuming, setResuming] = useState<string | null>(null);
  // PLA-I114-3: the screen of the Mapa a request is about; the project's floating Pedir opens with its card.
  const [aqui, setAqui] = useState<PedirAqui | null>(null);
  const resume = useMutation({
    mutationFn: (slug: string) => api.setProjectPaused(slug, false),
    onMutate: (slug) => setResuming(slug),
    onError: (e) => toast.error(e instanceof ApiError ? w.resumeFailed(e.code) : SLEEPY),
    onSettled: () => {
      setResuming(null);
      refresh();
    },
  });
  // F6: the company and this project both paused: one button resumes the two, the project first.
  const resumeBoth = useMutation({
    mutationFn: async (p: { slug: string; title: string }) => {
      await api.setProjectPaused(p.slug, false);
      await api.setCompanyPaused(false);
      return p.title;
    },
    onSuccess: (title) => toast(pausasWords().ambasHecho(title)),
    onError: (e) => toast.error(e instanceof ApiError ? w.resumeFailed(e.code) : SLEEPY),
    onSettled: refresh,
  });
  const resumeCompany = useMutation({
    mutationFn: () => api.setCompanyPaused(false),
    onError: (e) => toast.error(e instanceof ApiError ? w.resumeFailed(e.code) : SLEEPY),
    onSettled: refresh,
  });
  const ask = async (slug: string, input: AskInput) => {
    const r = await api.askProject(slug, input);
    refresh();
    return r;
  };
  const hoja = hojaOf(location.search);
  const hojaHref = (kind: HojaKind, slug?: string | null) => {
    const q = new URLSearchParams(location.search);
    q.delete("nuevo");
    q.set("hoja", slug ? `${kind}:${slug}` : kind);
    return `${location.pathname}?${q.toString()}`;
  };
  const closeHoja = () => {
    const q = new URLSearchParams(location.search);
    q.delete("hoja");
    q.delete("nuevo");
    const out = q.toString();
    navigate(`${location.pathname}${out ? `?${out}` : ""}`, { replace: true });
  };
  const openHoja = (kind: HojaKind, slug?: string | null) => navigate(hojaHref(kind, slug));

  // F7: the lists leave out the home project while it holds no work; reads by slug below use every project.
  const listed = useMemo(() => (company ? listedProjects(company.projects) : []), [company]);
  const lanes = useMemo(() => (company ? lanesOf(listed, listedProjects(summaries.data ?? []), decisions, paused) : []), [company, listed, summaries.data, decisions, paused]);
  // PLA-I120-1: Todos' rows, and the one count of what waits on the owner (the headline, the header, Te toca).
  const todos = useMemo(() => todosOf({ projects: listed, summaries: listedProjects(summaries.data ?? []), decisions, companyPaused: paused, now, timeZone }), [listed, summaries.data, decisions, paused, now, timeZone]);
  const project = at.slug ? (company?.projects.find((p) => p.slug === at.slug) ?? null) : null;
  // PLA-204: the bar's count beside «Todo» is the list's and the Panel's own (things, not tickets).
  const abiertas = useAbiertas(project, decisions, paused);
  const go = (to: Partial<At>, replace = false) => {
    const href = linkTo(to);
    if (href.startsWith("/ceo")) navigate(href, { replace });
    else navigate(href);
  };

  // PLA-I64-7: an old tab's address (t=ahora, pedidos, tablero, ideas, diseno, prs, docs; ver=pedido|lienzo|sueltos|
  // guardadas) is rewritten in place to its new one, keeping the rest of the address (a sheet, a doc, hasta).
  useEffect(() => {
    if (!at.slug) return;
    const q = new URLSearchParams(location.search);
    const t = q.get("t");
    const v = q.get("ver");
    const oldVer = !!v && /^(pedido|lienzo|sueltos|guardadas)(:|$)/.test(v);
    if (!(t && OLD_TAB[t]) && !oldVer) return;
    // PLA-I81-1: the list says its name unless a thing or a step beside it already implies it.
    if (at.tab === "todo" && (at.ver || at.paso)) q.delete("t");
    else q.set("t", at.tab);
    if (at.ver) q.set("ver", verParam(at.ver));
    else q.delete("ver");
    navigate(`${location.pathname}?${q.toString()}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  // Keys, as on /ceo, unless the owner is typing or a dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // PLA-I71: a key a widget already used (the org chart's arrows, a tab list) is not the page's.
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target) || document.querySelector("[role=dialog]")) return;
      // The brief has its own keys (J K, arrows, Enter, L, X, Z, Esc).
      if (!at.slug && at.view === "brief") return;
      if (e.key === "Escape") {
        e.preventDefault();
        go(escFrom(at), true);
        return;
      }
      if (!at.slug) return;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const i = lanes.findIndex((l) => l.slug === at.slug);
        const to = lanes[i + (e.key === "ArrowUp" ? -1 : 1)];
        if (to) {
          e.preventDefault();
          go({ slug: to.slug, tab: at.tab }, true);
        }
        return;
      }
      const k = e.key.toLowerCase();
      const door: Tab | null = k === "e" ? "equipo" : k === "m" ? "maquinas" : null;
      const to: Tab | null = door ? (at.tab === door && !at.ver ? ENTRY : door) : null;
      if (to) {
        e.preventDefault();
        go({ slug: at.slug, tab: to });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, lanes]);

  // PLA-I120-2: where a thing of Todos opens: its ficha, its step, the teammate, or its decision.
  const youTo = (slug: string, d: Decision) => (d.kind === "deliverable" || d.kind === "pr" ? linkTo({ slug, ver: { kind: "entrega", id: d.id } }) : d.kind === "release" ? hojaHref("publicar", slug) : hrefOf({ view: "tetoca", extra: { decision: d.id } }));
  const thingOf = (slug: string, i: TodoItem) => {
    const key = i.cosa?.key ?? i.idea;
    const tipo = i.cosa?.tipo;
    if (i.agent) return linkTo({ slug, ver: { kind: "miembro", agent: i.agent } });
    if (key && (!i.cosa || tipo === "pedido" || tipo === "idea")) return linkTo({ slug, ver: { kind: "idea", key } });
    if (key && (tipo === "iniciativa" || tipo === "suelto")) return linkTo({ slug, ver: { kind: tipo === "suelto" ? "paso" : "iniciativa", key } });
    if (tipo === "publicar") return hojaHref("publicar", slug);
    return i.decisions[0] ? youTo(slug, i.decisions[0]) : linkTo({ slug });
  };
  const streamLinks: StreamLinks = {
    project: (slug) => linkTo({ slug }),
    list: (slug) => linkTo({ slug, tab: "todo" }),
    thing: thingOf,
    open: (slug, i) => {
      const l = i.cosa?.palanca;
      if (l?.kind === "camino") return linkTo({ slug, tab: "camino", ver: { kind: "camino", sec: l.sec } });
      if (l?.kind === "publicar") return hojaHref("publicar", slug);
      if (l?.kind === "jugada" && l.action.kind === "link" && !i.decisions.length) return l.action.href.startsWith("#") ? ahoraLinks(slug).hash(l.action.href) : l.action.href;
      return i.decisions[0] ? youTo(slug, i.decisions[0]) : thingOf(slug, i);
    },
    idea: (slug, key) => linkTo({ slug, ver: { kind: "idea", key } }),
    step: (slug, key) => linkTo({ slug, ver: { kind: "paso", key } }),
    // The server's in-page anchors: «#te-toca» is Te toca, «#publicar» and the rest the project.
    reason: (slug, href) => (href === "#te-toca" ? linkTo({ view: "tetoca" }) : href.startsWith("#") ? linkTo({ slug }) : href),
    toca: linkTo({ view: "tetoca" }),
  };
  const pedirTo = (slug: string | null) => (isBuilt({ view: "pedir" }) ? hrefOf({ view: "pedir", extra: slug ? { p: slug } : {} }) : slug ? legacyHref({ slug }) : legacyHref({}));
  // PLA-296: inside a project, a decision opens where it lives (lib/aqui.ts), never on the company's Te toca.
  const ahoraLinks = (slug: string, tab?: Tab): AhoraLinks => ({
    entrega: (d) => linkTo({ slug, ver: { kind: "entrega", id: d.id } }),
    // With no decision named, the Panel's own Te toca drawer.
    tetoca: (d) => (d ? answerHref(slug, d, tab) : hrefOf({ slug, extra: { sel: "_toca" } })),
    paso: (key) => linkTo({ slug, ver: { kind: "paso", key } }),
    tablero: linkTo({ slug, tab: "todo" }),
    equipo: linkTo({ slug, tab: "equipo" }),
    miembro: (agent) => linkTo({ slug, ver: { kind: "miembro", agent } }),
    publicar: hojaHref("publicar", slug),
    pausar: hojaHref("pausar", slug),
    pagina: `/p/${encodeURIComponent(slug)}`,
    // PLA-296: «#te-toca» inside a project is the Panel's own Te toca (sel=_toca), not the company's.
    hash: (href) => (href === "#te-toca" ? hrefOf({ slug, extra: { sel: "_toca" } }) : href === "#publicar" ? hojaHref("publicar", slug) : linkTo({ slug })),
  });

  // PLA-I71-1: Equipo's places, a seat selected on the chart, and its work on the list.
  const equipoLinks = (slug: string): EquipoLinks => ({
    member: (agent) => linkTo({ slug, ver: { kind: "miembro", agent } }),
    equipo: linkTo({ slug, tab: "equipo" }),
    motor: linkTo({ slug, tab: "motores" }),
    sumar: linkTo({ slug, ver: { kind: "sumar" } }),
    // PLA-I71-2: the seat's panel keeps its tab in the address (&ficha=motor); Perfil has none.
    tab: (agent, t) => hrefOf({ slug, ver: { kind: "miembro", agent }, extra: t === "perfil" ? {} : { ficha: t } }),
    work: linkTo({ slug, tab: "todo" }),
    store: linkTo({ slug, ver: { kind: "tienda", skill: null } }),
    teams: linkTo({ slug, ver: { kind: "equipos" } }),
    checks: linkTo({ slug, ver: { kind: "revisiones", check: null } }),
  });
  const equiposLinks = (slug: string) => ({
    adopt: (team: string) => linkTo({ slug, ver: { kind: "adoptar", team } }),
    company: linkTo({ slug, ver: { kind: "compania" } }),
    equipos: linkTo({ slug, ver: { kind: "equipos" } }),
  });

  const pendLinks: PendLinks = {
    entrega: (d) => linkTo({ slug: d.project ?? undefined, ver: { kind: "entrega", id: d.id } }),
    publicar: (d) => hojaHref("publicar", d.project),
    project: (slug) => linkTo({ slug }),
  };
  const focusParam = new URLSearchParams(location.search).get("decision");

  const projectBody = (p: OrgProject) => {
    if (!isBuilt({ slug: p.slug, tab: at.tab, ver: at.ver })) return <NotYet what={at.ver ? w.thisOne : w.theTab(at.tab)} to={legacyHref(at)} />;
    // PLA-I64: opened from the list, a thing's view comes back to the list. PLA-I81-1: opened from the Panel (its
    // address says t=panel), it comes back to the Panel.
    const home: Tab = at.tab === ENTRY ? ENTRY : "todo";
    const todoHref = linkTo({ slug: p.slug, tab: home });
    if (at.ver?.kind === "entrega") {
      const verId = at.ver.id;
      const d = decisions.find((x) => x.id === verId);
      if (!d)
        return (
          <div className="cor-empty" data-pe>
            <PeState tone="green" icon="check" title={w.noLongerWaits}>
              <button data-pe-icon="back" type="button" className="pe-btn white" onClick={() => go({ slug: p.slug, tab: home })}>
                {home === ENTRY ? w.backToPanel : w.backToList}
              </button>
            </PeState>
          </div>
        );
      // PLA-296: a decision that is not a delivery (a question with no thing to open) is answered here, in the project.
      if (d.kind !== "deliverable" && d.kind !== "pr") return <AquiDecision p={p} d={d} decisions={decisions} acts={acts} back={todoHref} tab={home} />;
      return <Entrega p={p} d={d} acts={acts} back={todoHref} />;
    }
    const boardLinks: BoardLinks = {
      paso: (key) => linkTo({ slug: p.slug, ver: { kind: "paso", key } }),
      iniciativa: (key) => linkTo({ slug: p.slug, ver: { kind: "iniciativa", key } }),
      entrega: (d) => linkTo({ slug: p.slug, ver: { kind: "entrega", id: d.id } }),
      sueltos: todoHref,
      doc: (id) => linkTo({ slug: p.slug, ver: { kind: "doc", id } }),
    };
    // PLA-I65: an idea or an initiative opens the one ficha over the list (Cerrar goes back); a step keeps its view.
    const fichaLinks: FichaLinks = { doc: boardLinks.doc, paso: boardLinks.paso, entrega: boardLinks.entrega, pedir: pedirTo(p.slug) };
    // PLA-62: the lever the thing's row offered comes along (Pasar a Lista, Hacer primero, Detener, Reenviar).
    const carried = (key: string) => {
      const c = cosasOf({ p, decisions, ficha: null, companyPaused: paused }).grupos.flatMap((g) => g.cosas).find((x) => x.key === key);
      return c?.palanca && CARRIED.has(c.palanca.kind) ? <Palanca p={p} c={c} primary={false} acts={acts} decisions={decisions} links={carriedLinks} onFijar={(x) => openHoja("meta", x.slug)} /> : null;
    };
    // PLA-296: a decision by its id, answered where it lives inside this project.
    const answerOf = (id: string, tab?: Tab) => {
      if (!id) return hrefOf({ slug: p.slug, extra: { sel: "_toca" } });
      const d = decisions.find((x) => x.id === id);
      return d ? answerHref(p.slug, d, tab) : linkTo({ slug: p.slug, ...(tab ? { tab } : {}), ver: { kind: "entrega", id } });
    };
    const carriedLinks: PalancaLinks = {
      entrega: (id) => linkTo({ slug: p.slug, ver: { kind: "entrega", id } }),
      tetoca: (id) => answerOf(id, home),
      idea: (key) => linkTo({ slug: p.slug, ver: { kind: "idea", key } }),
      publicar: hojaHref("publicar", p.slug),
      ahora: ahoraLinks(p.slug, home),
    };
    if (at.ver?.kind === "idea" || at.ver?.kind === "iniciativa") return <Idea p={p} k={at.ver.key} now={now} timeZone={timeZone} acts={acts} decisions={decisions} links={fichaLinks} onClose={() => go({ slug: p.slug, tab: home })} extra={carried(at.ver.key)} />;
    // PLA-I106-5: a question asked from Pedir opens as a ficha over the list; its follow-up and «Pedirlo» send through
    // the same ask as the Pedir bar.
    if (at.ver?.kind === "duda")
      return (
        <DudaFicha
          key={at.ver.id}
          p={p}
          id={at.ver.id}
          now={now}
          timeZone={timeZone}
          onAsk={ask}
          links={{ duda: (id) => linkTo({ slug: p.slug, tab: at.tab, ver: { kind: "duda", id } }), thing: (key) => linkTo({ slug: p.slug, tab: at.tab, ver: thingVer(key) }) }}
          onClose={() => go({ slug: p.slug, tab: home })}
        />
      );
    // PLA-209: a step opens in the ficha's frame too; an initiative or an idea under this address opens in its own.
    if (at.ver?.kind === "paso") {
      const k = at.ver.key;
      const close = () => go({ slug: p.slug, tab: home });
      // PLA-I94-5: a step of an initiative opens inside the initiative's ficha, at its page (parte=paso:<key>); a loose
      // ticket keeps this step ficha.
      // PLA-296: decision=<id> rides along, so the question opens on that page.
      const asked = new URLSearchParams(location.search).get("decision");
      // PLA-I106-5: the loose step's arrows go to the rows before and after it in the list (the list's own order).
      const near = vecinos(cosasOf({ p, decisions, ficha: null, companyPaused: paused }).grupos.flatMap((g) => g.cosas).filter((c) => MANDO_TIPOS.has(c.tipo)), k);
      const rowTo = (c: { key: string; tipo: Tipo }) => linkTo({ slug: p.slug, tab: at.tab, ver: { kind: c.tipo === "suelto" ? "paso" : c.tipo === "iniciativa" ? "iniciativa" : "idea", key: c.key } });
      const inIni = (parent: string) => hrefOf({ slug: p.slug, tab: at.tab, ver: { kind: "iniciativa", key: parent }, extra: { [PARTE]: `paso:${k}`, ...(asked ? { decision: asked } : {}) } });
      return (
        <PasoEnSuIniciativa p={p} k={k} to={inIni}>
          <PasoFicha p={p} k={k} now={now} timeZone={timeZone} acts={acts} decisions={decisions} links={boardLinks} onClose={close} vecinos={{ prev: near.prev ? rowTo(near.prev) : null, next: near.next ? rowTo(near.next) : null }} other={() => <Idea p={p} k={k} now={now} timeZone={timeZone} acts={acts} decisions={decisions} links={fichaLinks} onClose={close} extra={carried(k)} />} />
        </PasoEnSuIniciativa>
      );
    }
    // PLA-I81-1: the Panel, the project's entry. PLA-I81-3: its card carries the list's own levers, and what opens
    // from it comes back to it (t=panel in the address).
    if (at.tab === ENTRY && !at.ver) {
      const from = { slug: p.slug, tab: ENTRY };
      // Where a thing opens from the Panel (its ficha, coming back here); the Panel's menu («⋯») points there too.
      const panelOpen = (c: Cosa) =>
        c.tipo === "pedido" || c.tipo === "idea"
          ? linkTo({ ...from, ver: { kind: "idea", key: c.key } })
          : c.tipo === "iniciativa"
            ? linkTo({ ...from, ver: { kind: "iniciativa", key: c.key } })
            : c.tipo === "suelto"
              ? linkTo({ ...from, ver: { kind: "paso", key: c.key } })
              : c.tipo === "publicar"
                ? hojaHref("publicar", p.slug)
                : answerOf(c.decisions[0] ?? "", ENTRY);
      const panelLinks: PalancaLinks = {
        entrega: (id) => linkTo({ ...from, ver: { kind: "entrega", id } }),
        tetoca: (id) => answerOf(id, ENTRY),
        idea: (key) => linkTo({ ...from, ver: { kind: "idea", key } }),
        publicar: hojaHref("publicar", p.slug),
        ahora: ahoraLinks(p.slug, ENTRY),
      };
      return (
        <Panel
          p={p}
          decisions={decisions}
          companyPaused={paused}
          now={now}
          timeZone={timeZone}
          links={{
            door: (t) => linkTo({ slug: p.slug, tab: t }),
            open: panelOpen,
          }}
          actOf={(c, primary) => <Palanca p={p} c={c} primary={primary} acts={acts} decisions={decisions} links={panelLinks} onFijar={(x) => openHoja("meta", x.slug)} />}
          mandoOf={(c) => (MANDO_TIPOS.has(c.tipo) ? <Mando slug={p.slug} k={c.key} title={c.title} href={panelOpen(c)} acts={acts} /> : null)}
        />
      );
    }
    if (at.tab === "todo" && !at.ver) {
      const todoLinks: TodoLinks = {
        open: (c) =>
          c.tipo === "pedido" || c.tipo === "idea"
            ? linkTo({ slug: p.slug, tab: "todo", ver: { kind: "idea", key: c.key } })
            : c.tipo === "iniciativa"
              ? linkTo({ slug: p.slug, tab: "todo", ver: { kind: "iniciativa", key: c.key } })
              : c.tipo === "suelto"
                ? linkTo({ slug: p.slug, tab: "todo", ver: { kind: "paso", key: c.key } })
                : c.tipo === "publicar"
                  ? hojaHref("publicar", p.slug)
                  : answerOf(c.decisions[0] ?? "", "todo"),
        hecha: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "iniciativa", key } }),
        idea: (key) => linkTo({ slug: p.slug, ver: { kind: "idea", key } }),
        paso: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "paso", key } }),
        hecho: linkTo({ slug: p.slug, tab: "hecho" }),
        reanudar: hojaHref("reanudar", p.slug),
      };
      const palancaLinks: PalancaLinks = {
        entrega: (id) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "entrega", id } }),
        tetoca: (id) => answerOf(id, "todo"),
        idea: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "idea", key } }),
        publicar: hojaHref("publicar", p.slug),
        ahora: ahoraLinks(p.slug, "todo"),
      };
      // PLA-I3-5: a step of a row's thread opens in the panel beside the list (?paso=<K>). Opening it from the list adds
      // one entry to the history (Back closes it); moving between steps replaces it; Cerrar goes back to that entry.
      const fromList = !!(location.state as { lado?: boolean } | null)?.lado;
      const openPaso = (k: string | null) => {
        if (k === null) {
          if (fromList) navigate(-1);
          else navigate(hrefOf(pasoAt(p.slug, null)), { replace: true });
          return;
        }
        if (k === at.paso) return;
        navigate(hrefOf(pasoAt(p.slug, k)), { replace: !!at.paso, state: at.paso ? location.state : { lado: true } });
      };
      const tickets = [...(p.tablero?.initiatives.flatMap((i) => i.tickets) ?? []), ...(p.tablero?.loose ?? [])];
      const panel = (cosas: Parameters<typeof cosaOfPaso>[0]) => {
        const k = at.paso;
        if (!k) return null;
        const c = cosaOfPaso(cosas, k);
        const ticket = tickets.find((t) => t.key === k) ?? null;
        const parent = ticket?.parent_key ? (p.tablero?.initiatives.find((i) => i.key === ticket.parent_key) ?? null) : null;
        const iniciativa = c?.tipo === "iniciativa" ? { key: c.key, title: c.title } : parent ? { key: parent.key, title: parent.title } : null;
        return (
          <PasoLado
            slug={p.slug}
            k={k}
            tramos={c?.hilo.tramos ?? []}
            etapa={ticket?.etapa ?? null}
            iniciativa={iniciativa}
            links={{ full: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "paso", key } }), iniciativa: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "iniciativa", key } }) }}
            onMove={openPaso}
            onClose={() => openPaso(null)}
            now={now}
          />
        );
      };
      return (
        <Todo
          p={p}
          decisions={decisions}
          links={todoLinks}
          lado={{ open: at.paso ?? null, onPaso: openPaso, onClose: () => openPaso(null) }}
          panel={panel}
          timeZone={timeZone}
          companyPaused={paused}
          mandoOf={(c) => (MANDO_TIPOS.has(c.tipo) ? <Mando slug={p.slug} k={c.key} title={c.title} href={todoLinks.open(c)} acts={acts} /> : null)}
          barra={(chosen, clear, keep) => <MandoBarra slug={p.slug} acts={acts} items={chosen.map((c) => ({ key: c.key, title: c.title, kind: c.tipo === "iniciativa" ? "initiative" : c.tipo === "suelto" ? "ticket" : "idea" }))} onClear={clear} onLeft={keep} />}
          actOf={(c, cosas) => <Palanca p={p} c={c} primary={!p.paused && c.grupo === "toca" && cosas.grupos[0]?.cosas[0]?.key === c.key} acts={acts} decisions={decisions} links={palancaLinks} onFijar={(x) => openHoja("meta", x.slug)} />}
          plan={
            !p.paused && !paused && !(p.route && p.route.legs.length > 0) ? (
              <Btn kind="secondary" onClick={() => acts.plan(p.slug, PLAN_ASK)} disabled={acts.busy === `${p.slug}:plan`} data-control="planear">
                {acts.busy === `${p.slug}:plan` ? w.asking : w.makePlan}
              </Btn>
            ) : undefined
          }
          top={(cosas) => {
            const line = nowLine(p, decisions, now, { companyPaused: paused, timeZone });
            const reason = p.light_reason && p.light !== "ok" && p.light !== "needs_owner" ? p.light_reason : null;
            // When nothing waits on him: the building's nudge (start a teammate, past the guard too) or the light's.
            const nudge =
              line.state !== "you" && line.action ? (
                <MoveButton p={p} a={line.action} d={null} primary={false} acts={acts} links={ahoraLinks(p.slug)} onFijar={(x) => openHoja("meta", x.slug)} />
              ) : line.state !== "you" && reason?.action && cosas.abiertas > 0 ? (
                <Link className="cor-btn secondary" to={reason.action.href.startsWith("#") ? ahoraLinks(p.slug).hash(reason.action.href) : reason.action.href} data-light-action>
                  {reason.action.label}
                </Link>
              ) : null;
            // PLA-I77-5, -6: the nudge beside the pulse; none while the project is paused (the bar resumes it).
            return (
              <Cabeza
                slug={p.slug}
                nudge={pausaDe(paused, p.paused) === "proyecto" ? undefined : nudge}
                why={nudgeWhy(p)}
              />
            );
          }}
        />
      );
    }
    // PLA-I71-4: the skill store, inside Equipo.
    if (at.ver?.kind === "tienda")
      return (
        <TiendaPage
          p={p}
          selected={at.ver.skill}
          nav={<EquipoNav links={equipoLinks(p.slug)} at="store" />}
          links={{
            pick: (skill) => linkTo({ slug: p.slug, ver: { kind: "tienda", skill } }),
            tryIn: (agent, skill) => hrefOf({ slug: p.slug, ver: { kind: "miembro", agent }, extra: { ficha: "habilidades", skill } }),
            traer: linkTo({ slug: p.slug, ver: { kind: "traer" } }),
          }}
        />
      );
    // PLA-I71-6: the team catalog, adopting one, and the whole company in a file.
    // PLA-I104: Equipo › Revisiones.
    if (at.ver?.kind === "revisiones")
      return <RevisionesPage p={p} open={at.ver.check} nav={<EquipoNav links={equipoLinks(p.slug)} at="checks" />} links={{ check: (id) => linkTo({ slug: p.slug, ver: { kind: "revisiones", check: id } }), home: linkTo({ slug: p.slug, ver: { kind: "revisiones", check: null } }), lessons: linkTo({ slug: p.slug, tab: "equipo" }) }} />;
    if (at.ver?.kind === "equipos") return <EquiposPage p={p} nav={<EquipoNav links={equipoLinks(p.slug)} at="teams" />} links={equiposLinks(p.slug)} />;
    if (at.ver?.kind === "adoptar") return <AdoptarPage p={p} team={at.ver.team} links={equiposLinks(p.slug)} onDone={() => navigate(linkTo({ slug: p.slug, tab: "equipo" }))} />;
    if (at.ver?.kind === "compania") return <CompaniaPage links={equiposLinks(p.slug)} />;
    // PLA-I71-5: bring a skill from outside, reviewed before install.
    if (at.ver?.kind === "traer")
      return <TraerPage p={p} back={linkTo({ slug: p.slug, ver: { kind: "tienda", skill: null } })} onBrought={(skill) => navigate(linkTo({ slug: p.slug, ver: { kind: "tienda", skill } }))} />;
    if (at.tab === "equipo")
      return (
        <Equipo
          p={p}
          companyPaused={paused}
          focus={at.ver?.kind === "miembro" ? at.ver.agent : at.ver?.kind === "sumar" ? "sumar" : null}
          tab={fichaTabOf(new URLSearchParams(location.search).get("ficha"))}
          openSkill={new URLSearchParams(location.search).get("skill")}
          links={equipoLinks(p.slug)}
          motorDefault={company?.motor_default}
        />
      );
    // PLA-135: a doc opens across the whole page: from Ajustes («Docs del proyecto») it goes back there, from a thing's
    // ficha (or an old Archivo address) back to the list.
    if (at.ver?.kind === "doc" && (at.tab === "todo" || at.tab === "ajustes")) {
      const home = at.tab;
      return (
        <DocLector
          key={at.ver.id}
          p={p}
          id={at.ver.id}
          back={home}
          backTo={linkTo({ slug: p.slug, tab: home })}
          docTo={(id) => linkTo({ slug: p.slug, tab: home, ver: { kind: "doc", id } })}
          thingTo={(key) => linkTo({ slug: p.slug, ver: thingVer(key) })}
        />
      );
    }
    // PLA-I68-2: a PR opens from Camino's Propuestas and comes back there.
    if (at.tab === "camino" && at.ver?.kind === "pr") {
      const back = (
        <Link to={linkTo({ slug: p.slug, tab: "camino", ver: { kind: "camino", sec: "propuestas" } })} className="cor-strip-back cor-door-back" data-control="volver-camino">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M9.5 3.5 5 8l4.5 4.5" />
          </svg>
          {tabName("camino")}
        </Link>
      );
      const arch = { slug: p.slug, tab: "camino" as Tab };
      return (
        <div className="pe-prs-page" data-pe>
          <div className="pe-prs-head">
            {back}
            <h2>{caminoWords().sections.propuestas}</h2>
          </div>
          <Prs p={p} decisions={decisions} open={at.ver.n} links={{ pr: (n) => linkTo({ ...arch, ver: { kind: "pr", n } }), paso: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "paso", key } }), entrega: (d) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "entrega", id: d.id } }) }} />
        </div>
      );
    }
    if (at.tab === "hecho")
      return (
        <HechoView
          p={p}
          timeZone={timeZone}
          hasta={new URLSearchParams(location.search).get("hasta")}
          links={{
            iniciativa: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "iniciativa", key } }),
            paso: (key) => linkTo({ slug: p.slug, tab: "todo", ver: { kind: "paso", key } }),
            antes: (hasta) => hrefOf({ slug: p.slug, tab: "hecho", extra: { hasta } }),
            ahora: linkTo({ slug: p.slug, tab: "hecho" }),
            todo: linkTo({ slug: p.slug, tab: "todo" }),
          }}
        />
      );
    if (at.tab === "motores")
      return (
        <>
        <EquipoNav links={equipoLinks(p.slug)} at="motores" />
        <Motores
          p={p}
          def={company?.motor_default}
          signIn={company?.claude_sign_in}
          planTo="/machine"
          acts={acts}
          now={now}
          timeZone={timeZone}
          onSave={async (save) => {
            const out = await api.saveMotores(save);
            // PLA-I82-20 (guided test 4): the view reads the saved motors before it says «Guardado».
            await refreshAfter(client, "motores", p.slug);
            return out;
          }}
        />
        </>
      );
    if (at.tab === "maquinas")
      return (
        // PLA-I2-9: Plania's own migrations are a chip and a drawer inside Máquinas (only for Plania, only while one waits).
        <Maquinas
          p={p}
          focus={at.ver?.kind === "maq" ? at.ver.what : at.ver?.kind === "tabla" ? `tabla:${at.ver.name}` : null}
          onFocus={(what) => navigate(linkTo({ slug: p.slug, tab: "maquinas", ver: what ? (what.startsWith("tabla:") ? { kind: "tabla", name: what.slice(6) } : { kind: "maq", what }) : null }), { replace: true })}
          onPedir={(text) => navigate(hrefOf({ view: "pedir", extra: { p: p.slug, texto: text } }))}
        />
      );
    // NEWPROJ-6: the project's settings.
    // PLA-I3-2: Borrar opens from here (the same ?hoja=borrar sheet), no longer from the bar.
    // Ajustes redesign: Planes links «Despliegue» to its door.
    if (at.tab === "ajustes")
      return <Ajustes p={p} borrarTo={hojaHref("borrar", p.slug)} docTo={(id) => linkTo({ slug: p.slug, tab: "ajustes", ver: { kind: "doc", id } })} despliegueTo={linkTo({ slug: p.slug, tab: "camino" })} />;
    // PLA-I66-2: the project's logo, its six faces and the repo's icon files.
    if (at.tab === "marca") return <Marca p={p} />;
    // PLA-I110-1: how the project's app is built, read from its code.
    // PLA-I110-4: a part or a screen open is in the address (ver=parte:<key>, ver=pantalla:<route>).
    if (at.tab === "mapa")
      return (
        <Mapa
          p={p}
          open={at.ver?.kind === "parte" || at.ver?.kind === "pantalla" ? at.ver : null}
          hrefOf={(ver) => linkTo({ slug: p.slug, tab: "mapa", ver })}
          pedirHref={(texto) => hrefOf({ view: "pedir", extra: { p: p.slug, texto } })}
          onPedirAqui={setAqui}
        />
      );
    // PLA-I68-2: Camino, how the project's code reaches people.
    if (at.tab === "camino")
      return (
        <Camino
          p={p}
          sec={at.ver?.kind === "camino" ? at.ver.sec : "resumen"}
          hrefOf={(sec) => linkTo({ slug: p.slug, tab: "camino", ...(sec === "resumen" ? {} : { ver: { kind: "camino", sec } }) })}
          prHref={(n) => linkTo({ slug: p.slug, tab: "camino", ver: { kind: "pr", n } })}
          ajustesHref={(sec) => `${linkTo({ slug: p.slug, tab: "ajustes" })}#ajustes-${sec}`}
        />
      );
    return <NotYet what={w.thisOne} to={legacyHref(at)} />;
  };

  const body = () => {
    if (at.view === "piezas") return <Piezas />;
    if (at.view === "brief") return <BriefPlace now={now} timeZone={timeZone} asistente={company?.asistente ?? null} />;
    if (comp.isError && !company) return at.slug ? <ReadError what={w.theCompany} onRetry={() => void comp.refetch()} /> : <CnReadError what={w.theCompany} onRetry={() => void comp.refetch()} />;
    if (!company)
      return at.slug ? (
        <div className="cor-skel" style={{ margin: "22px 32px", flex: 1 }} role="status" aria-busy="true" aria-label={w.loadingCompany} />
      ) : (
        <>
          <CnLoading view={at.view} label={w.loadingCompany} />
          {at.view === "corriente" && <PedirBar projects={[]} disabled onAsk={ask} pedirTo={(slug) => pedirTo(slug)} />}
        </>
      );
    if (at.slug) {
      if (!project)
        return (
          <div className="cn-page-state" data-no-project={at.slug}>
            <CnState
              title={w.noProject(at.slug)}
              text={w.noProjectWhy}
              actions={
                <Btn kind="primary" className="big" onClick={() => go({ view: "corriente" })}>
                  <CnIcon name="back" size={15} />
                  {w.backToStream}
                </Btn>
              }
            />
          </div>
        );
      return (
        <div className="cor-project" data-project={project.slug}>
          <div className="cor-pbody">{projectBody(project)}</div>
          {/* PLA-I112-1: Pedir floats at the bottom right of every tab and opens a panel; nothing leaves the project. */}
          <PedirFlota
            key={project.slug}
            p={project}
            fab={pedirFlotaShows(at.tab)}
            aqui={aqui}
            onAqui={setAqui}
            primary={!project.paused && !decisions.some((d) => d.project === project.slug && pending(d))}
            disabled={paused}
            onAsk={ask}
            onPictures={refresh}
            onResume={async (slug) => (await api.setProjectPaused(slug, false), refresh())}
            pedidosTo={(slug) => linkTo({ slug, tab: "todo" })}
            dudaTo={(slug, id) => linkTo({ slug, tab: "todo", ver: { kind: "duda", id } })}
          />
        </div>
      );
    }
    if (at.view === "corriente")
      return (
        <Stream
          todos={todos}
          projects={listed}
          now={now}
          timeZone={timeZone}
          acts={acts}
          links={streamLinks}
          pendLinks={pendLinks}
          onResume={(slug) => void openHoja("reanudar", slug)}
          onNew={() => void openHoja("nuevo")}
          onGoal={(slug) => void openHoja("meta", slug)}
          resuming={resuming}
          stopped={paused ? { busy: resumeCompany.isPending, onResume: () => resumeCompany.mutate() } : null}
          pedir={<PedirBar projects={listed} disabled={paused} offHint={paused ? words(TODOS_WORDS).resumeToAsk : undefined} onAsk={ask} pedirTo={(slug) => pedirTo(slug)} />}
        />
      );
    if (at.view === "tetoca")
      return (
        <TeToca
          company={company}
          decisions={decisions}
          focus={focusParam}
          now={now}
          timeZone={timeZone}
          acts={acts}
          links={{ ...pendLinks, consulta: (slug) => pedirTo(slug) }}
          onFocus={(id) => navigate(hrefOf({ view: "tetoca", extra: { decision: id } }), { replace: true })}
          askTo={pedirTo(null)}
          onFijar={(slug) => void openHoja("meta", slug)}
          things={todos.things}
          thingTo={thingOf}
          actOf={(slug, item) => <YouAction slug={slug} item={item} hands={{ acts, links: streamLinks, onGoal: (x) => void openHoja("meta", x), onOpen: () => void navigate(streamLinks.open(slug, item)) }} />}
        />
      );
    if (at.view === "pedir")
      return <Pedir projects={listedProjects(company.projects, new URLSearchParams(location.search).get("p"))} initial={pedirInitial(location.search)} initialText={new URLSearchParams(location.search).get("texto")} initialQuestion={new URLSearchParams(location.search).get("pregunta")} disabled={paused} onAsk={ask} onPictures={refresh} onUnsure={async (text) => (await api.postMessage(company.asistente.thread_id, text), refresh())} pedidosTo={(slug) => linkTo({ slug, tab: "todo" })} dudaTo={(slug, id) => linkTo({ slug, tab: "todo", ver: { kind: "duda", id } })} onResume={async (slug) => (await api.setProjectPaused(slug, false), refresh())} />;
    return <NotYet what={w.thisOne} to={legacyHref(at)} />;
  };

  // PLA-I3-2: the project view's one bar (the strip and the project's bar, merged).
  const bar = project ? (
    <ProjectBar
      slug={project.slug}
      title={project.title}
      lanes={lanes}
      tab={at.tab}
      href={(t) => linkTo({ slug: project.slug, tab: t })}
      projectHref={(slug) => linkTo({ slug, tab: at.tab })}
      back={hrefOf({ view: "corriente" })}
      team={teamWord(project.team.length)}
      open={abiertas}
      paused={project.paused}
      pauseHref={hojaHref("pausar", project.slug)}
      resumeHref={pausaDe(paused, project.paused) === "proyecto" ? hojaHref("reanudar", project.slug) : undefined}
    />
  ) : null;

  return (
    <div className={(at.slug && project) || at.view === "piezas" ? "cor" : "cor cn"} data-corriente={at.slug ? `proyecto:${at.tab}` : at.view}>
      <span className="cor-aura" aria-hidden />
      {bar ?? (
        <Head view={at.slug ? (company && !project ? "corriente" : null) : at.view} waiting={todos.waiting} now={now} briefToca={briefToca} paused={paused} quiet={!company} closeTo={at.view === "pedir" ? hrefOf({ view: "corriente" }) : undefined} />
      )}
      {project && pausaDe(paused, project.paused) === "ambas" ? (
        <div className="cor-notice amber" role="status" data-banner="paused-both">
          <span>{pausasWords().ambasAviso(project.title)}</span>
          <Btn kind="amber" small disabled={resumeBoth.isPending} onClick={() => resumeBoth.mutate(project)} data-control="reanudar-ambas">
            {resumeBoth.isPending ? w.resuming : pausasWords().ambasBoton(project.title)}
          </Btn>
        </div>
      ) : paused && (at.slug || at.view !== "corriente") && (
        // PLA-I120-2: Todos says it in its own headline, with the button beside it.
        <div className="cor-notice amber" role="status" data-banner="paused">
          <span>{w.companyStopped}</span>
          <Btn kind="amber" small disabled={resumeCompany.isPending} onClick={() => resumeCompany.mutate()} data-control="reanudar-compania">
            {resumeCompany.isPending ? w.resuming : w.resumeCompany}
          </Btn>
        </div>
      )}
      <div className="cor-main">{body()}</div>
      {new URLSearchParams(location.search).get("doc") && (
        <DocHoja
          id={new URLSearchParams(location.search).get("doc")!}
          onClose={() => {
            const q = new URLSearchParams(location.search);
            q.delete("doc");
            navigate(`${location.pathname}${q.toString() ? `?${q}` : ""}`, { replace: true });
          }}
        />
      )}
      {hoja && company && (() => {
        const hp = hoja.slug ? (company.projects.find((x) => x.slug === hoja.slug) ?? null) : null;
        if (hoja.kind === "nuevo") return <NuevoProyecto onClose={closeHoja} onOpen={(slug) => navigate(linkTo({ slug }))} />;
        if (!hp) return null;
        if (hoja.kind === "pausar") return <Pausar p={hp} onClose={closeHoja} onDone={() => (closeHoja(), refresh())} />;
        if (hoja.kind === "reanudar") return <Reanudar p={hp} companyPaused={paused} onClose={closeHoja} onDone={() => (closeHoja(), refresh())} plomeriaTo="/machine" />;
        if (hoja.kind === "meta") return <Meta p={hp} onClose={closeHoja} />;
        // NEWPROJ-7: after a delete, back to the company (La corriente), where the project is gone.
        if (hoja.kind === "borrar") return <BorrarProyecto p={hp} onClose={closeHoja} onDone={() => (navigate(linkTo({ view: "corriente" }), { replace: true }), refresh())} />;
        const release = decisions.find((d) => d.project === hp.slug && d.kind === "release" && !d.state) ?? null;
        const first = decisions.find((d) => d.project === hp.slug && pending(d) && d.kind !== "release") ?? null;
        return <Publicar p={hp} release={release} first={first} firstTo={first ? (first.kind === "deliverable" || first.kind === "pr" ? linkTo({ slug: hp.slug, ver: { kind: "entrega", id: first.id } }) : answerHref(hp.slug, first)) : null} entrando={acts.decisions.busy?.key === "aprobar-publicar"} aprobadoAt={acts.decisions.landed?.key === "aprobar-publicar" ? acts.decisions.landed.at : null} onClose={closeHoja} />;
      })()}
    </div>
  );
};
