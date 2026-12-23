// PLA-I72-5: Máquinas, el cuarto de máquinas. Redesign (canvas Equipo y Máquinas, boards Maquinas*, Maq*, MaqMovil*,
// Piezas): for whoever looks after the project's services on this Mac. A row of summary chips on top (copies, on, a
// copy that did not start, an initiative with no copy yet, the leftovers, the project's check-up, Plania's own
// migrations) with «Entrar a tu app» at the right as a popover (the test user and its kept password, the eye, copy,
// Cambiarla); the shared machines on the left (Esta Mac, Motor de bases, Llaves de la app); one row per copy (its
// ring and state, its Servidor switch, Borrar la copia, its server, its base, its app); the leftovers below; and each
// detail in a floating drawer (Esc closes it), a sheet from the bottom on a phone. No still of the app, no Tomar
// captura, no Pruebas and no test walk here: the app opens in its own tab. Rules and words in lib/cuarto.ts and
// lib/maquinas-words.ts (CUARTO_WORDS), tested without a browser. Pieces: maquinas-partes.tsx; drawer bodies:
// maquinas-cajones.tsx; styles: maquinas.css.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, Copy, Database, Eye, EyeOff, Folder, KeyRound, Laptop, Server } from "lucide-react";
import { ApiError, api, type OrgProject } from "@/lib/api";
import type { LlavesRead, MaquinasRead } from "@/lib/maquinas";
import {
  appUrl,
  copyName,
  copySub,
  cpuText,
  dayOf,
  focusKey,
  focusOf,
  leftLine,
  pct,
  pillTone,
  pillWord,
  rowState,
  since,
  size,
  sizeText,
  summaryOf,
  switchOf,
  type Copia,
  type CopiasRead,
  type EntrarRead,
  type Focus,
  type Numeros,
  type RowState,
  type Sobrante,
  type SobrantesRead,
} from "@/lib/cuarto";
import { words } from "@/lib/i18n";
import { TROPIEZO_WORDS, type TropiezosRead } from "@/lib/tropiezos";
import { Logo } from "./parts";
import { B, Cajon, Dot, Fig, Meter, OpenApp, Pill, Ring, W, copyText, errText, type Tone } from "./maquinas-partes";
import { BaseBody, FilasBody, LlavesBody, MacBody, MotorBody, ServerBody, engineIsOff, type Act, type BodyProps } from "./maquinas-cajones";
import { RevisionCajon, RevisionChip, useRevision } from "./revision";
import { MigracionesCajon, MigracionesChip, useMigracionesPropias } from "./migraciones-propias";

const ringOf = (s: RowState): "on" | "starting" | "failed" | "off" | "never" => (s === "on" || s === "outside" ? "on" : s === "starting" ? "starting" : s === "failed" ? "failed" : s === "never" ? "never" : "off");
const toneOf = (s: RowState): Tone => {
  const t = pillTone(s);
  return t === "" ? "idle" : t;
};

// ---- «Entrar a tu app», the popover at the top right

const Entrar = ({ slug, read, copias }: { slug: string; read: EntrarRead | undefined; copias: Copia[] }) => {
  const w = W();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [show, setShow] = useState(false);
  const [ask, setAsk] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const change = useMutation({
    mutationFn: () => api.cambiarContrasena(slug),
    onSuccess: (r) => {
      client.setQueryData(["maq-entrar", slug], r);
      setAsk(false);
      setShow(true);
      toast.success(w.changed(r.set_in.length), r.stale.length ? { description: w.staleCopies(r.stale.length) } : undefined);
    },
    onError: (e) => toast.error(errText(e, w.errPassword)),
  });
  if (!read) return null;
  const pw = read.password;
  const stale = read.stale.filter((id) => copias.some((c) => c.id === id));
  return (
    <div
      className="mq-entrar"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <button type="button" className={`mq-b secondary mq-entrar-b ${open ? "on" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)} data-control="entrar">
        <KeyRound size={15} aria-hidden />
        {w.login}
        <ChevronDown size={15} aria-hidden className="mq-chev" />
      </button>
      {open && (
        <div className="mq-pop" role="group" aria-label={w.login} data-entrar>
          <h3>{w.login}</h3>
          {!read.user ? (
            <p className="mq-note">{w.noUser}</p>
          ) : (
            <>
              <div className="mq-pf">
                <span>{w.user}</span>
                <b className="mono" data-usuario>
                  {read.user}
                </b>
                <span className="mq-pfi">
                  <button type="button" className="mq-ico" aria-label={w.copyUser} onClick={() => void copyText(read.user!, w.copied)} data-control="copiar-usuario">
                    <Copy size={15} aria-hidden />
                  </button>
                </span>
              </div>
              {read.can_password && (
                <div className="mq-pf">
                  <span>{w.password}</span>
                  <b className={`mono ${!pw ? "unset" : !show ? "masked" : ""}`} data-contrasena={show && pw ? "visible" : "oculta"} title={stale.length ? w.staleCopies(stale.length) : undefined}>
                    {pw ? (show ? pw : "••••••••••") : w.noPassword}
                  </b>
                  {pw && (
                    <span className="mq-pfi">
                      <button type="button" className="mq-ico" aria-pressed={show} aria-label={show ? w.hide : w.show} onClick={() => setShow(!show)} data-control="ojo">
                        {show ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                      </button>
                      <button type="button" className="mq-ico" aria-label={w.copyPassword} onClick={() => void copyText(pw, w.copied)} data-control="copiar-contrasena">
                        <Copy size={15} aria-hidden />
                      </button>
                    </span>
                  )}
                </div>
              )}
              {read.can_password &&
                (!pw ? (
                  <div className="mq-pfoot">
                    <span />
                    <B sm disabled={change.isPending} onClick={() => change.mutate()} data-control="poner-contrasena">
                      {w.setOne}
                    </B>
                  </div>
                ) : ask ? (
                  <>
                    <div className="mq-pfoot ask">
                      <span>{w.changeAsk}</span>
                      <B kind="primary" disabled={change.isPending} onClick={() => change.mutate()} data-control="cambiar-si">
                        {w.changeAll}
                      </B>
                      <B kind="quiet" onClick={() => setAsk(false)} data-control="cambiar-no">
                        {w.no}
                      </B>
                    </div>
                    {stale.length > 0 && <p className="mq-note">{w.staleCopies(stale.length)}</p>}
                  </>
                ) : (
                  <div className="mq-pfoot">
                    <span>{w.loginSame}</span>
                    <B sm onClick={() => setAsk(true)} data-control="cambiarla">
                      {w.change}
                    </B>
                  </div>
                ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};

// ---- one row per copy

type RowProps = { slug: string; p: OrgProject; c: Copia; n: Numeros | undefined; ownBases: boolean; open: Focus | null; busy: string | null; onOpen: (f: Focus) => void; act: Act };

const Cell = ({ label, sub, go, tone, focus, onClick, disabled, children, foot, footTone, ...rest }: { label: string; sub: string; go?: boolean; tone?: "bad"; focus?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; foot: ReactNode; footTone?: "bad" | "warn" | "" } & Record<`data-${string}`, string> & { "aria-label": string }) => {
  const w = W();
  return (
    <button type="button" className={`mq-cell ${tone ?? ""} ${focus ? "focus" : ""}`} onClick={onClick} disabled={disabled} {...rest}>
      <span className="mq-cellh">
        <span className="mq-cap">{label}</span>
        <span className="mq-cells mono">{sub}</span>
        {go && <span className="mq-go">{w.detail}</span>}
      </span>
      <span className="mq-figs row">{children}</span>
      <span className={`mq-foot mono ${footTone ?? ""}`}>{foot}</span>
    </button>
  );
};

const Line = ({ slug, p, c, n, ownBases, open, busy, onOpen, act }: RowProps) => {
  const w = W();
  const [askDel, setAskDel] = useState(false);
  const st = rowState(c);
  const sw = switchOf(c);
  const sn = n?.servers[c.id];
  const bn = n?.bases[c.id];
  const name = copyName(c);
  const url = appUrl(c);
  const copySize = (sn?.disk?.total ?? 0) + (bn?.size_bytes ?? 0);
  const live = st === "on";
  const mem = size(sn?.mem_bytes ?? null);
  const dsk = size(sn?.disk?.total ?? null);
  const bsize = size(bn?.size_bytes ?? null);
  const baseSub = c.kind === "inicio" ? (ownBases ? w.baseCopyOfApp : w.baseOfApp) : w.baseOfStart(dayOf(bn?.origin.at ?? null));
  const pending = bn?.migrations?.pending ?? 0;
  const mine = open && open.who === c.id ? open.part : null;
  const serverFoot = st === "failed" ? (sn?.line ?? c.error ?? "") : st === "off" ? w.offLine : st === "outside" ? w.outsideLine : st === "starting" ? w.startingLine : st === "unavailable" ? (c.detail ?? c.error ?? sn?.line ?? "") : (sn?.line ?? "");
  const answers = live || st === "outside";
  const phoneLine = [answers ? w.respondsLine(sn?.response_ms ?? null) : "", copySize > 0 ? w.onDisk(sizeText(copySize)) : ""].filter(Boolean).join(" · ");
  return (
    <div className={`mq-row ${st}`} data-copia={c.id} data-estado={st}>
      <div className="mq-id">
        <button type="button" className="mq-idb" onClick={() => onOpen({ who: c.id, part: "servidor" })} aria-label={`${w.server} · ${name}`} data-abre="copia">
          <Ring tone={ringOf(st)}>
            <Logo slug={p.slug} title={p.title} size="sm" />
          </Ring>
          <span className="mq-idt">
            <b title={name}>{name}</b>
            <span>{copySub(c)}</span>
          </span>
        </button>
        <div className="mq-meta">
          <Pill tone={toneOf(st)}>{pillWord(st)}</Pill>
          {copySize > 0 && <span className="mq-size">{w.onDisk(sizeText(copySize))}</span>}
        </div>
        {phoneLine && <p className="mq-pl">{phoneLine}</p>}
        <div className="mq-meta">
          <button
            type="button"
            role="switch"
            aria-checked={sw.on}
            className="mq-sw"
            disabled={!sw.can || !!busy || st === "unavailable" || st === "outside"}
            aria-label={w.serverSwitch(name, sw.on)}
            onClick={() => act(`sw:${c.id}`, () => api.copiaAct(slug, c.id, sw.on ? "apagar" : "encender"))}
            data-control="servidor"
          >
            <span className="mq-tr" aria-hidden />
            {w.server}
          </button>
          {c.kind === "iniciativa" && c.made && (
            <B kind="quiet" sm className="mq-del" onClick={() => setAskDel(true)} data-control="borrar-copia">
              {w.deleteCopy}
            </B>
          )}
          <span className="mq-phone-open">
            <OpenApp url={url} primary={!!url} label={w.openAppOf(name)} data-control="abrir-app-movil" />
          </span>
        </div>
      </div>
      {askDel ? (
        <div className="mq-ask" role="alertdialog" aria-label={w.deleteCopy}>
          <p>{w.deleteAsk(name, sizeText(copySize))}</p>
          <span className="mq-acts">
            <B
              kind="danger"
              disabled={!!busy}
              onClick={() =>
                act(`del:${c.id}`, () => api.copiaAct(slug, c.id, "borrar"), () => {
                  setAskDel(false);
                  toast.success(w.freed(name));
                })
              }
              data-control="borrar-copia-si"
            >
              {w.deleteYes}
            </B>
            <B kind="quiet" onClick={() => setAskDel(false)} data-control="borrar-copia-no">
              {w.no}
            </B>
          </span>
        </div>
      ) : st === "never" ? (
        <div className="mq-ask never">
          <p>{w.noCopyYet}</p>
          <span className="mq-acts">
            <B disabled={!!busy} onClick={() => act(`sw:${c.id}`, () => api.copiaAct(slug, c.id, "encender"))} aria-label={w.makeCopyOf(c.title)} data-control="hacer-copia-fila">
              {w.makeCopyBtn}
            </B>
          </span>
        </div>
      ) : (
        <>
          <Cell
            label={w.server}
            sub={c.port ? `localhost:${c.port}` : st === "starting" ? w.lookingPort : ""}
            go
            tone={st === "failed" ? "bad" : undefined}
            focus={mine === "servidor"}
            onClick={() => onOpen({ who: c.id, part: "servidor" })}
            aria-label={`${w.server} · ${name}`}
            data-abre="servidor"
            foot={serverFoot}
            footTone={st === "failed" ? "bad" : ""}
          >
            <Fig label={w.cpu} n={live ? cpuText(sn?.cpu ?? null) : "—"} unit="%" samples={live ? (sn?.cpu_samples ?? []) : undefined} />
            <Fig label={w.mem} n={live && mem ? mem.v : "—"} unit={live && mem ? mem.u : "MB"} samples={live ? (sn?.mem_samples ?? []) : undefined} />
            <Fig label={w.disk} n={dsk?.v ?? "—"} unit={dsk?.u ?? ""} />
            <Fig label={w.up} n={live ? since(sn?.uptime_s ?? null) : "—"} />
          </Cell>
          {c.database ? (
            <Cell
              label={w.base}
              sub={baseSub}
              go
              tone={bn && !bn.reachable ? "bad" : undefined}
              focus={mine === "base" || mine === "filas"}
              onClick={() => onOpen({ who: c.id, part: "base" })}
              aria-label={`${w.base} · ${name}`}
              data-abre="base"
              foot={bn && !bn.reachable ? w.baseUnreachable : bn ? [bn.tables !== null ? w.tables(bn.tables) : null, bn.migrations ? (pending ? w.migrationsPending(pending) : w.migrationsOk) : null].filter(Boolean).join(" · ") : ""}
              footTone={bn && !bn.reachable ? "bad" : pending ? "warn" : ""}
            >
              <Fig label={w.size} n={bsize?.v ?? "—"} unit={bsize?.u ?? ""} />
              <Fig label={w.rows} n={bn?.rows !== null && bn?.rows !== undefined ? bn.rows.toLocaleString() : "—"} />
              <Fig label={w.connections} n={bn?.connections !== null && bn?.connections !== undefined ? String(bn.connections) : "—"} dim={!bn?.connections} />
            </Cell>
          ) : (
            <Cell label={w.base} sub="" onClick={() => undefined} disabled aria-label={`${w.base} · ${name}`} data-abre="base" foot={c.kind === "inicio" ? w.noBase : ""}>
              {null}
            </Cell>
          )}
          <div className="mq-app">
            <span className="mq-appt">
              <span>{answers ? w.yourAppAnswers : w.yourApp}</span>
              <b className={answers || st === "starting" ? "" : "dim"}>{answers ? w.answersIn(sn?.response_ms ?? null) : st === "starting" ? w.startingApp : w.noServer}</b>
            </span>
            <OpenApp url={url} sm primary={!!url} label={w.openAppOf(name)} data-control="abrir-app" />
          </div>
        </>
      )}
    </div>
  );
};

// ---- the leftovers

const LeftIcon = ({ kind }: { kind: "db" | "server" | "folder" }) => (kind === "db" ? <Database size={14} aria-hidden /> : kind === "server" ? <Server size={14} aria-hidden /> : <Folder size={14} aria-hidden />);
const Leftovers = ({ slug, read, busy, act }: { slug: string; read: SobrantesRead | undefined; busy: string | null; act: Act }) => {
  const w = W();
  const [askAll, setAskAll] = useState(false);
  const list = read?.sobrantes ?? [];
  const total = sizeText(read?.total_bytes ?? 0);
  return (
    <section className={`mq-left ${list.length ? "" : "clean"}`} aria-label={w.leftTitle} id="mq-sobrantes" data-sobrantes={list.length}>
      <div className="mq-lh">
        <span className="mq-lt">
          <Dot tone={list.length ? "warn" : "ok"} />
          {w.leftTitle}
        </span>
        <span className="mq-lhint">{!list.length ? w.leftNone : askAll ? w.delAllAsk(list.length, total) : w.leftHint}</span>
        {list.length > 0 &&
          (askAll ? (
            <span className="mq-acts">
              <B
                kind="danger"
                sm
                disabled={!!busy}
                onClick={() =>
                  act("sob:todo", () => api.borrarSobrantes(slug, list.length), () => {
                    setAskAll(false);
                    toast.success(w.freed(w.leftTitle));
                  })
                }
                data-control="borrar-todo-si"
              >
                {w.delAllYes}
              </B>
              <B kind="quiet" sm onClick={() => setAskAll(false)} data-control="borrar-todo-no">
                {w.no}
              </B>
            </span>
          ) : (
            <B kind="danger" sm onClick={() => setAskAll(true)} data-control="borrar-todo">
              {w.delAll(total)}
            </B>
          ))}
      </div>
      {list.map((s: Sobrante) => {
        const l = leftLine(s);
        return (
          <div className="mq-lr" key={s.id} data-sobrante={s.id}>
            <span className="mq-lk">
              <LeftIcon kind={l.icon} />
              <span>{l.kind}</span>
              {l.amount && <em>· {l.amount}</em>}
            </span>
            <b className={s.kind === "carpeta" ? undefined : "mono"} title={s.kind === "carpeta" ? l.name : s.name}>
              {l.name}
            </b>
            <span className="mq-lf" title={l.from}>
              {l.from}
            </span>
            <B kind="danger" sm disabled={!!busy} onClick={() => act(`sob:${s.id}`, () => api.borrarSobrante(slug, s.id), () => toast.success(w.freed(l.name)))} data-control="borrar-sobrante">
              {l.button}
            </B>
          </div>
        );
      })}
    </section>
  );
};

// ---- the drawer

const Drawer = (props: BodyProps & { f: Focus }) => {
  const { f, r, llaves, onOpen, n, maq, trop } = props;
  const w = W();
  const close = () => onOpen(null);
  const c = f.who === "shared" ? null : (r.copias.find((x) => x.id === f.who) ?? null);
  let title = "";
  let pill: [Tone, string] | null = null;
  let sub = "";
  let body: ReactNode = null;
  let wide = false;
  if (f.who === "shared" && f.part === "mac") {
    title = w.mac;
    sub = w.macSub;
    pill = (trop?.total ?? 0) > 0 ? ["warn", words(TROPIEZO_WORDS).chip(trop!.total)] : null;
    body = <MacBody {...props} />;
  } else if (f.who === "shared" && f.part === "motor") {
    const off = engineIsOff(n, maq);
    title = w.engine;
    pill = off ? ["bad", w.engineOff] : ["ok", w.engineOn];
    sub = w.engineSub(n?.engine.version ?? null);
    body = <MotorBody {...props} />;
  } else if (f.who === "shared" && f.part === "llaves") {
    const list = llaves?.llaves ?? [];
    const missing = list.filter((l) => !l.set).length;
    title = w.keys;
    pill = list.length ? (missing ? ["bad", w.keysMissing(missing)] : ["ok", w.keysAll(list.length)]) : null;
    sub = w.keysSub(llaves?.env_file ?? null);
    body = <LlavesBody {...props} />;
  } else if (c && f.part === "filas") {
    title = w.rowsTitle(f.table);
    sub = w.rowsSub(f.table, c.database ?? "");
    wide = true;
    body = <FilasBody key={`${c.id}:${f.table}`} {...props} c={c} table={f.table} />;
  } else if (c && (f.part === "servidor" || f.part === "base")) {
    title = copyName(c);
    pill = [toneOf(rowState(c)), pillWord(rowState(c))];
    sub = f.part === "servidor" ? w.serverSub(c.port) : w.baseSub(c.database ?? "");
    body = f.part === "servidor" ? <ServerBody key={c.id} {...props} c={c} /> : <BaseBody key={c.id} {...props} c={c} />;
  } else return null;
  return (
    <Cajon title={title} pill={pill} sub={sub} wide={wide} onClose={close} data-drawer={focusKey(f)}>
      {body}
    </Cajon>
  );
};

// ---- the door

export const Maquinas = ({ p, onPedir, focus, onFocus }: { p: OrgProject; onPedir: (text: string) => void; focus: string | null; onFocus: (what: string | null) => void }) => {
  const w = W();
  const s = p.slug;
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const copias = useQuery<CopiasRead>({
    queryKey: ["maq-copias", s],
    queryFn: () => api.copias(s),
    refetchInterval: (x) => (x.state.data?.copias.some((c) => c.phase === "starting" || c.phase === "capturing") ? 1500 : 10_000),
    retry: 1,
  });
  // The numbers are read only while this door is open: the query lives as long as the component.
  const numeros = useQuery<Numeros>({ queryKey: ["maq-numeros", s], queryFn: () => api.numeros(s), refetchInterval: 5000, retry: 0 });
  const sobrantes = useQuery<SobrantesRead>({ queryKey: ["maq-sobrantes", s], queryFn: () => api.sobrantes(s), refetchInterval: 30_000, retry: 0 });
  const entrar = useQuery<EntrarRead>({ queryKey: ["maq-entrar", s], queryFn: () => api.entrar(s), retry: 0 });
  const llaves = useQuery<LlavesRead>({ queryKey: ["maq-llaves", s], queryFn: () => api.llaves(s), staleTime: 30_000, retry: 0 });
  const maq = useQuery<MaquinasRead>({ queryKey: ["maquinas", s], queryFn: () => api.maquinas(s), staleTime: 15_000, retry: 0 });
  // PLA-I100-1: what runs tripped on that was the machine's (the Mac's drawer: its pill and its section).
  const trop = useQuery<TropiezosRead>({ queryKey: ["maq-tropiezos", s], queryFn: () => api.tropiezos(s), staleTime: 60_000, retry: 0 });
  // PLA-I74-6: the project's check-up, a chip and its drawer. PLA-I2-9: Plania's own migrations, only for Plania.
  const revision = useRevision(s);
  const propias = useMigracionesPropias(s);
  const r = copias.data;
  const f = useMemo(() => focusOf(focus, r?.copias ?? []), [focus, r]);
  const open = (x: Focus | null) => onFocus(x ? focusKey(x) : null);

  useEffect(() => {
    if (!f) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onFocus(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [f, onFocus]);

  const refresh = () => {
    for (const k of ["maq-copias", "maq-numeros", "maq-sobrantes", "maq-entrar", "maq-llaves", "maquinas", "maq-tablas", "maq-bitacora"]) void client.invalidateQueries({ queryKey: [k, s] });
    void client.invalidateQueries({ queryKey: ["maquinas-tablero"] });
  };
  const run = useMutation({
    mutationFn: async (x: { key: string; call: () => Promise<unknown>; ok?: () => void }) => {
      const out = (await x.call()) as Partial<CopiasRead> | undefined;
      // A copy action answers with the copies: the screen knows at once which one is starting (its base may be being
      // made, so its tables are not read until it is up).
      if (out && Array.isArray(out.copias)) client.setQueryData(["maq-copias", s], out);
      x.ok?.();
    },
    onMutate: (x) => setBusy(x.key),
    // A leftover list that changed since it was shown is read again by the refresh below.
    onError: (e) => toast.error(e instanceof ApiError && e.code === "LEFTOVERS_CHANGED" ? w.leftChanged : errText(e, w.errDo)),
    onSettled: () => {
      setBusy(null);
      refresh();
    },
  });
  const act: Act = (key, call, ok) => {
    if (!run.isPending) run.mutate({ key, call, ok });
  };

  if (copias.isError && !r)
    return (
      <div className="mq nv-page" data-maquinas="cuarto">
        <div className="mq-empty" role="alert" data-error={w.readWhat}>
          <p>{w.readFail(w.readWhat)}</p>
          <B onClick={() => void copias.refetch()} data-control="reintentar">
            {w.retryRead}
          </B>
        </div>
      </div>
    );
  if (!r)
    return (
      <div className="mq nv-page" data-maquinas="cuarto" role="status" aria-busy="true" aria-label={w.reading}>
        <p className="mq-reading">{w.readingLine}</p>
        <div className="mq-grid">
          <div className="mq-rail">
            {[0, 1, 2].map((i) => (
              <span key={i} className="mq-skel rail" />
            ))}
          </div>
          <div className="mq-main">
            {[0, 1, 2].map((i) => (
              <span key={i} className="mq-skel" />
            ))}
          </div>
        </div>
      </div>
    );

  const sum = summaryOf(r, sobrantes.data);
  const n = numeros.data;
  const mac = n?.mac;
  const diskUsed = mac?.disk_total && mac.disk_free !== null ? mac.disk_total - mac.disk_free : null;
  const memUsed = mac?.mem_total && mac.mem_free !== null ? mac.mem_total - mac.mem_free : null;
  const memShare = pct(memUsed, mac?.mem_total ?? null);
  const diskShare = pct(diskUsed, mac?.disk_total ?? null);
  const e = n?.engine;
  const engineOff = engineIsOff(n, maq.data);
  const keyList = llaves.data?.llaves ?? [];
  const missing = keyList.filter((k) => !k.set);
  const leftBases = (sobrantes.data?.sobrantes ?? []).filter((x) => x.kind === "base").length;
  const free = size(mac?.disk_free ?? null);
  const sharedOpen = f?.who === "shared" ? f.part : null;
  const liveBases = r.copias.filter((c) => c.database && (c.made || c.kind === "inicio")).length;
  // An open initiative with no copy yet is a chip that makes it, and a row that says how.
  const unmade = r.copias.filter((c) => rowState(c) === "never");
  const configured = r.configured;
  const props: BodyProps = { slug: s, r, n, left: sobrantes.data, llaves: llaves.data, maq: maq.data, trop: trop.data, busy, editKey, setEditKey, onOpen: open, onPedir, act };
  const openKeys = () => {
    if (missing.length) setEditKey(missing[0]!.name);
    open({ who: "shared", part: "llaves" });
  };
  const engineValue = !n ? "—" : engineOff ? w.engineOff : w.engineOn;
  const keysValue = keyList.length ? (missing.length ? w.keysMissing(missing.length) : w.keysAll(keyList.length)) : llaves.data ? w.keysZero : "—";

  return (
    <div className={`mq nv-page ${f ? "open" : ""}`} data-maquinas="cuarto" data-cajon={f ? focusKey(f) : undefined}>
      <h2 className="mq-sr">{w.title}</h2>
      <div className="mq-top">
        <div className="mq-chips">
          <span className="mq-chip still">
            <b>{configured ? sum.total : 0}</b> {w.copies(configured ? sum.total : 0)}
          </span>
          {configured && (
            <span className="mq-chip still">
              <Dot tone={sum.on ? "ok" : "idle"} />
              <b>{sum.on}</b> {w.onCount(sum.on)}
            </span>
          )}
          {sum.failed.map((x) => (
            <button key={x.id} type="button" className="mq-chip bad" onClick={() => open({ who: x.id, part: "servidor" })} data-control="chip-fallo">
              <Dot tone="bad" />
              {w.didNotStart(x.name)}
            </button>
          ))}
          {unmade.map((c) => (
            <button key={c.id} type="button" className="mq-chip add" disabled={!!busy} onClick={() => act(`sw:${c.id}`, () => api.copiaAct(s, c.id, "encender"))} aria-label={w.makeCopyOf(c.title)} title={w.makeCopyOf(c.title)} data-control="hacer-copia" data-copia-nueva={c.id}>
              + {c.title}
            </button>
          ))}
          {sum.leftovers > 0 && (
            <button type="button" className="mq-chip warn" onClick={() => document.getElementById("mq-sobrantes")?.scrollIntoView({ block: "center", behavior: "smooth" })} data-control="chip-sobrantes">
              <Dot tone="warn" />
              {w.leftovers(sum.leftovers, sizeText(sum.leftover_bytes))}
            </button>
          )}
          {configured && <RevisionChip r={revision.data} open={sharedOpen === "revision"} onOpen={() => open(sharedOpen === "revision" ? null : { who: "shared", part: "revision" })} />}
          <MigracionesChip data={propias.data} open={sharedOpen === "migraciones"} onOpen={() => open(sharedOpen === "migraciones" ? null : { who: "shared", part: "migraciones" })} />
        </div>
        {configured && <Entrar slug={s} read={entrar.data} copias={r.copias} />}
      </div>

      <div className="mq-grid">
        <div className="mq-rail">
          <button type="button" className={`mq-card mq-mach ${sharedOpen === "mac" ? "focus" : ""}`} onClick={() => open({ who: "shared", part: "mac" })} data-abre="mac">
            <span className="mq-mh">
              <Laptop size={16} aria-hidden />
              <b>{w.mac}</b>
              <span className="mq-go">{w.macGo}</span>
            </span>
            <span className="mq-mval">
              {free ? `${free.v} ${free.u}` : "—"}
              <small>{w.freeDisk}</small>
            </span>
            <span className="mq-meters">
              <Meter label={w.disk} value={`${diskShare ?? "—"} %`} share={diskShare} warn={(diskShare ?? 0) > 90} />
              <Meter label={w.memory} value={`${memShare ?? "—"} %`} share={memShare} warn={(memShare ?? 0) > 75} />
            </span>
          </button>
          <button type="button" className={`mq-card mq-mach ${engineOff ? "bad" : ""} ${sharedOpen === "motor" ? "focus" : ""}`} onClick={() => open({ who: "shared", part: "motor" })} data-abre="motor">
            <span className="mq-mh">
              <Database size={16} aria-hidden />
              <b>{w.engine}</b>
              <span className="mq-go">{w.engineGo}</span>
            </span>
            <span className={`mq-mval ${engineOff ? "bad" : ""}`}>
              {engineValue}
              {!engineOff && e?.uptime_s ? <small>{w.engineSince(since(e.uptime_s))}</small> : null}
            </span>
            <Meter label={w.connections} value={e?.max_connections ? w.connOf(engineOff ? 0 : (e.connections ?? 0), e.max_connections) : "—"} share={pct(engineOff ? 0 : (e?.connections ?? null), e?.max_connections ?? null)} />
            <span className="mq-msub">
              {w.liveBases(engineOff ? 0 : liveBases)}
              {leftBases > 0 && (
                <>
                  {" · "}
                  <span className="warn">{w.leftBases(leftBases)}</span>
                </>
              )}
            </span>
          </button>
          {configured && (
            <button type="button" className={`mq-card mq-mach ${missing.length ? "bad" : ""} ${sharedOpen === "llaves" ? "focus" : ""}`} onClick={openKeys} data-abre="llaves">
              <span className="mq-mh">
                <KeyRound size={16} aria-hidden />
                <b>{w.keys}</b>
                <span className="mq-go">{missing.length ? w.keysPut : w.keysSee}</span>
              </span>
              <span className={`mq-mval ${missing.length ? "bad" : ""}`}>
                {keysValue}
                {missing.length > 0 && <small>{w.keysOf(keyList.length)}</small>}
              </span>
              <span className="mq-keyrow" aria-hidden>
                {keyList.slice(0, 24).map((k) => (
                  <i key={k.name} className={k.set ? "" : "miss"} />
                ))}
              </span>
              <span className="mq-msub">
                {missing.length ? (
                  <>
                    <span className="bad mono">{missing[0]!.name}</span>
                    {missing[0]!.iniciativas?.length ? ` · ${missing[0]!.iniciativas.map((k) => r.copias.find((c) => c.key === k)?.title ?? k).join(", ")}` : ""}
                  </>
                ) : keyList.length ? (
                  w.keysRead
                ) : (
                  w.keysNone
                )}
              </span>
            </button>
          )}
        </div>
        <div className="mq-main">
          {!configured ? (
            <div className="mq-empty" role="status">
              <Ring tone="never">
                <Logo slug={p.slug} title={p.title} size="sm" />
              </Ring>
              <h3>{r.no_code ? w.noCode : w.unconfigured}</h3>
              <p>{r.no_code ? w.noCodeLead : w.unconfiguredLead}</p>
              {!r.no_code && (
                <B kind="primary" disabled={!!busy} onClick={() => act("configurar", () => api.configurar(s))} data-control="configurar">
                  {w.configure}
                </B>
              )}
            </div>
          ) : (
            <div className="mq-rows">
              {r.copias.map((c) => (
                <Line key={c.id} slug={s} p={p} c={c} n={n} ownBases={r.own_bases} open={f} busy={busy} onOpen={open} act={act} />
              ))}
            </div>
          )}
          {/* On a phone the shared machines are three tiles under the copies. */}
          <div className="mq-tiles">
            <button type="button" className="mq-tile" onClick={() => open({ who: "shared", part: "mac" })} data-abre="mac-movil">
              <Laptop size={16} aria-hidden />
              <span>
                <small>{w.mac}</small>
                <b>{free ? `${free.v} ${free.u}` : "—"}</b>
              </span>
            </button>
            <button type="button" className={`mq-tile ${engineOff ? "bad" : ""}`} onClick={() => open({ who: "shared", part: "motor" })} data-abre="motor-movil">
              <Database size={16} aria-hidden />
              <span>
                <small>{w.engineShort}</small>
                <b>{engineValue}</b>
              </span>
            </button>
            {configured && (
              <button type="button" className={`mq-tile ${missing.length ? "bad" : ""}`} onClick={openKeys} data-abre="llaves-movil">
                <KeyRound size={16} aria-hidden />
                <span>
                  <small>{w.keysShort}</small>
                  <b>{keysValue}</b>
                </span>
              </button>
            )}
          </div>
          {configured && <Leftovers slug={s} read={sobrantes.data} busy={busy} act={act} />}
        </div>
      </div>

      {f && <button type="button" className="mq-scrim" aria-label={w.close} tabIndex={-1} onClick={() => open(null)} />}
      {f?.who === "shared" && f.part === "revision" ? (
        revision.data ? <RevisionCajon slug={s} r={revision.data} onClose={() => open(null)} /> : null
      ) : f?.who === "shared" && f.part === "migraciones" ? (
        <MigracionesCajon data={propias.data} onClose={() => open(null)} />
      ) : f ? (
        <Drawer {...props} f={f} />
      ) : null}
    </div>
  );
};
