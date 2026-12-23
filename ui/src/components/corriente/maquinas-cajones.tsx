// PLA-I72-5 (redesign, canvas Equipo y Máquinas): the body of each Máquinas drawer. Esta Mac (with the machine's
// tropiezos, PLA-I100-1), Motor de bases, Llaves de la app, a copy's Servidor and Base, and one table's rows. What
// deletes asks in place: the question replaces the buttons, never a window on top. Words in lib/maquinas-words.ts.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronLeft } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import type { LlavesRead, MaquinasRead, RowsRead, TablesRead } from "@/lib/maquinas";
import { appUrl, basesList, copyName, cpuText, diskBars, errorLine, isOn, leftLine, missingKey, rowState, since, size, sizeText, switchOf, type Copia, type CopiasRead, type Focus, type Numeros, type SobrantesRead } from "@/lib/cuarto";
import { words } from "@/lib/i18n";
import { TROPIEZO_WORDS, tropiezoLines, type TropiezosRead } from "@/lib/tropiezos";
import { B, Call, Danger, Fig, Li, OpenApp, Sec, Toggle, W, copyText, errText, num } from "./maquinas-partes";

export type Act = (key: string, call: () => Promise<unknown>, ok?: () => void) => void;
export type BodyProps = {
  slug: string;
  r: CopiasRead;
  n: Numeros | undefined;
  left: SobrantesRead | undefined;
  llaves: LlavesRead | undefined;
  maq: MaquinasRead | undefined;
  trop: TropiezosRead | undefined;
  busy: string | null;
  editKey: string | null;
  setEditKey: (k: string | null) => void;
  onOpen: (f: Focus | null) => void;
  onPedir: (text: string) => void;
  act: Act;
};

const failedTail = (x: { ok: boolean; steps: { tail: string[] }[] }) => x.steps.at(-1)?.tail.at(-1) ?? null;
export const engineIsOff = (n: Numeros | undefined, maq: MaquinasRead | undefined) => (!!n && !n.engine.on) || maq?.base.state === "off";

// ---- Esta Mac

// PLA-I100-1: what runs tripped on that was the machine's, by kind, the largest first. Counted from what runs report.
export const Tropiezos = ({ read }: { read: TropiezosRead | undefined }) => {
  const w = words(TROPIEZO_WORDS);
  const t = tropiezoLines(read);
  if (!read) return null;
  return (
    <Sec title={w.title} aside={w.aside(read.days)} data-tropiezos={t.total}>
      <div className="mq-list">
        {t.lines.length === 0 && <p className="mq-note">{w.none}</p>}
        {t.lines.map((l) => (
          <Li key={l.kind} data-tropiezo={l.kind} name={<span title={l.name}>{l.name}</span>} sub={l.times} value={<>{l.noted && <span className="mq-tag ok">{w.noted}</span>}<b className="mq-count">{l.count}</b></>} />
        ))}
      </div>
      {t.more > 0 && <p className="mq-note">{w.more(t.more)}</p>}
      {t.lines.length > 0 && <p className="mq-note">{w.note}</p>}
    </Sec>
  );
};

export const MacBody = ({ slug, r, n, left, trop, busy, onOpen, act }: BodyProps) => {
  const w = W();
  const m = n?.mac;
  const dFree = size(m?.disk_free ?? null);
  const mFree = size(m?.mem_free ?? null);
  const on = r.copias.filter(isOn);
  // Board MaqMacTropiezos: when runs tripped on the machine, that list comes right after memory, before the disk.
  const tripped = (trop?.total ?? 0) > 0;
  return (
    <>
      <div className="mq-figs s2">
        <Fig label={w.freeDiskT} n={dFree?.v ?? "—"} unit={dFree ? `${dFree.u} ${w.ofT(sizeText(m?.disk_total ?? null))}` : ""} />
        <Fig label={w.freeMemT} n={mFree?.v ?? "—"} unit={mFree ? `${mFree.u} ${w.ofT(sizeText(m?.mem_total ?? null))}` : ""} />
      </div>
      <Sec title={w.usesMemory}>
        <div className="mq-list">
          {on.length === 0 && <p className="mq-note">{w.nothingOn}</p>}
          {on.map((x) => (
            <Li
              key={x.id}
              name={copyName(x)}
              sub={w.serverOf}
              value={sizeText(n?.servers[x.id]?.mem_bytes ?? null) || "—"}
              act={
                <B sm disabled={!!busy || !x.managed} onClick={() => act(`sw:${x.id}`, () => api.copiaAct(slug, x.id, "apagar"))} data-control="mac-apagar">
                  {w.turnOff}
                </B>
              }
            />
          ))}
        </div>
      </Sec>
      {tripped && <Tropiezos read={trop} />}
      <Sec title={w.usesDisk}>
        <div className="mq-list">
          {r.copias
            .filter((x) => x.made || x.kind === "inicio")
            .map((x) => (
              <Li
                key={x.id}
                name={copyName(x)}
                sub={w.folderAndBase}
                value={sizeText((n?.servers[x.id]?.disk?.total ?? 0) + (n?.bases[x.id]?.size_bytes ?? 0)) || "—"}
                act={
                  <B sm onClick={() => onOpen({ who: x.id, part: "servidor" })} data-control="mac-ver-copia">
                    {w.see}
                  </B>
                }
              />
            ))}
          {(left?.total ?? 0) > 0 && (
            <Li
              tone="warn"
              name={w.leftTitle}
              sub={w.leftRow}
              value={sizeText(left!.total_bytes)}
              act={
                <B
                  sm
                  onClick={() => {
                    onOpen(null);
                    setTimeout(() => document.getElementById("mq-sobrantes")?.scrollIntoView({ block: "center" }), 50);
                  }}
                  data-control="mac-ver-sobrantes"
                >
                  {w.see}
                </B>
              }
            />
          )}
        </div>
      </Sec>
      <p className="mq-note">{w.macNote}</p>
      {!tripped && <Tropiezos read={trop} />}
    </>
  );
};

// ---- Motor de bases

export const MotorBody = ({ slug, r, n, left, maq, busy, onOpen, act }: BodyProps) => {
  const w = W();
  const [ask, setAsk] = useState(false);
  const e = n?.engine;
  const lever = maq?.base.lever;
  const off = engineIsOff(n, maq);
  const bases = basesList(r, n);
  const leftBases = (left?.sobrantes ?? []).filter((x) => x.kind === "base");
  const lives = r.copias.filter((x) => x.database && (x.made || x.kind === "inicio")).length;
  return (
    <>
      {off && lever?.can && (
        <Call
          tone="bad"
          acts={
            <B kind="primary" disabled={!!busy} onClick={() => act("motor:on", () => api.baseLever(slug, "encender"))} data-control="motor-encender">
              {w.engineOnBtn}
            </B>
          }
        >
          {w.engineOffNow}
        </Call>
      )}
      <div className="mq-figs s3">
        <Fig label={w.basesOf} n={String(e?.project_bases ?? bases.length + leftBases.length)} />
        <Fig label={w.connections} n={off ? "0" : num(e?.connections)} unit={e?.max_connections ? w.ofT(String(e.max_connections)) : ""} />
        <Fig label={w.upT} n={off ? "—" : since(e?.uptime_s ?? null)} />
      </div>
      <Sec title={w.theBases}>
        <div className="mq-list">
          {bases.map((b) => (
            <Li
              key={b.id}
              name={b.name}
              sub={
                <span className="mono-ish">
                  {b.db} · {off ? w.liveCopy(null) : w.liveCopy(b.conns)}
                </span>
              }
              value={sizeText(b.size) || "—"}
              act={
                <B sm onClick={() => onOpen({ who: b.id, part: "base" })} data-control="motor-ver-base">
                  {w.see}
                </B>
              }
            />
          ))}
          {leftBases.map((s) => (
            <Li
              key={s.id}
              tone="warn"
              mono
              name={s.name}
              sub={`${w.leftBase} · ${leftLine(s).from}`}
              value={sizeText(s.size_bytes)}
              act={
                <B sm kind="danger" disabled={!!busy} onClick={() => act(`sob:${s.id}`, () => api.borrarSobrante(slug, s.id), () => toast.success(w.freed(s.name)))} data-control="motor-borrar-sobrante">
                  {w.del}
                </B>
              }
            />
          ))}
          {!bases.length && !leftBases.length && <p className="mq-note">{off ? w.basesNoneOff : w.basesNone}</p>}
        </div>
        <p className="mq-note">{w.engineNote}</p>
      </Sec>
      {!lever?.can ? (
        <p className="mq-note">{lever?.reason ?? w.engineCant}</p>
      ) : off ? null : (
        <Danger
          title={w.allProjects}
          acts={
            ask ? (
              <>
                <B kind="danger" disabled={!!busy} onClick={() => act("motor:off", () => api.baseLever(slug, "apagar"), () => setAsk(false))} data-control="motor-apagar-si">
                  {w.engineOffBtn}
                </B>
                <B kind="quiet" onClick={() => setAsk(false)} data-control="motor-apagar-no">
                  {w.keyCancel}
                </B>
              </>
            ) : (
              <B kind="danger" onClick={() => setAsk(true)} data-control="motor-apagar">
                {w.engineAskBtn}
              </B>
            )
          }
        >
          {ask ? w.engineConfirm(lives) : w.engineAsk}
        </Danger>
      )}
    </>
  );
};

// ---- Llaves de la app

const KeyRow = ({ slug, name, set, only, builds, buildsFixed, editing, onEdit, onSaved }: { slug: string; name: string; set: boolean; only?: string[]; builds: boolean; buildsFixed: boolean; editing: boolean; onEdit: (on: boolean) => void; onSaved: (r: LlavesRead, saved?: string) => void }) => {
  const w = W();
  const [value, setValue] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);
  const save = useMutation({
    mutationFn: () => api.ponerLlave(slug, name, value),
    onSuccess: (r) => {
      setValue("");
      onEdit(false);
      onSaved(r, name);
    },
    onError: (e) => toast.error(errText(e, w.keyErr)),
  });
  // PLA-298: whether Taller builds get this key (settings.runner.test_env). Only for a key the app file sets.
  const obra = useMutation({
    mutationFn: (on: boolean) => api.llaveCompilaciones(slug, name, on),
    onSuccess: (r, on) => {
      onSaved(r);
      toast.success(on ? w.keyBuildsOn(name) : w.keyBuildsOff(name));
    },
    onError: (e) => toast.error(errText(e, w.keyBuildsErr)),
  });
  return (
    <div className={`mq-key ${set ? "" : "bad"} ${editing ? "editing" : ""}`} data-llave={name}>
      <span className="mq-kt">
        <b className="mono">{name}</b>
        {only?.length ? <span>{w.keyOnly(only.join(", "))}</span> : null}
        {set && buildsFixed && builds ? <span data-llave-obras="siempre">{w.keyBuildsAlways}</span> : null}
        {set && !buildsFixed ? (
          <Toggle sm on={builds} disabled={obra.isPending} onChange={(v) => obra.mutate(v)} label={w.keyBuildsAria(name)} data-control="llave-compilaciones">
            {w.keyBuilds}
          </Toggle>
        ) : null}
      </span>
      <span className={`mq-kv ${set ? "ok" : "bad"}`}>{set ? w.keySetWord : w.keyMissingWord}</span>
      {!editing && (
        <B sm kind={set ? "secondary" : "primary"} onClick={() => onEdit(true)} data-control="llave-poner" aria-label={`${set ? w.keyChangeBtn : w.keyPutBtn} ${name}`}>
          {set ? w.keyChangeBtn : w.keyPutBtn}
        </B>
      )}
      {editing && (
        <form
          className="mq-kf"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim() && !save.isPending) save.mutate();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onEdit(false);
            }
          }}
        >
          <input ref={field} type="password" className="mq-input mono" value={value} onChange={(e) => setValue(e.target.value)} placeholder={w.keyPlaceholder(name)} aria-label={w.keyValue(name)} autoComplete="new-password" spellCheck={false} data-campo="llave-valor" />
          <span className="mq-acts">
            <B kind="primary" type="submit" disabled={!value.trim() || save.isPending} data-control="llave-guardar">
              {w.keySave}
            </B>
            <B kind="quiet" onClick={() => onEdit(false)} data-control="llave-cancelar">
              {w.keyCancel}
            </B>
          </span>
        </form>
      )}
    </div>
  );
};

export const LlavesBody = ({ slug, r, llaves, busy, editKey, setEditKey, act }: BodyProps) => {
  const w = W();
  const client = useQueryClient();
  const [restart, setRestart] = useState<{ id: string; title: string }[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const list = llaves?.llaves ?? [];
  // The key being written (or one that is missing) goes last, in its own frame, as on the board.
  const order = [...list].sort((a, b) => Number(a.name === editKey || !a.set) - Number(b.name === editKey || !b.set));
  return (
    <>
      {saved && <p className="mq-said ok">{w.keySaved(saved)}</p>}
      {restart.length > 0 && (
        <Call
          tone="info"
          acts={
            <B
              kind="primary"
              disabled={!!busy}
              onClick={() =>
                act("reiniciar-todas", () => api.reiniciarEncendidas(slug), () => {
                  toast.success(w.restarted(restart.length));
                  setRestart([]);
                })
              }
              data-control="reiniciar-encendidas"
            >
              {w.keyRestartBtn(restart.length)}
            </B>
          }
        >
          {w.keyRestartAsk}
        </Call>
      )}
      <div className="mq-keys">
        {list.length === 0 && <p className="mq-note">{w.keysNone}</p>}
        {order.map((l) => (
          <KeyRow
            key={l.name}
            slug={slug}
            name={l.name}
            set={l.set}
            only={l.iniciativas?.map((k) => r.copias.find((c) => c.key === k)?.title ?? "")?.filter(Boolean)}
            builds={l.builds}
            buildsFixed={l.builds_fixed}
            editing={editKey === l.name}
            onEdit={(on) => setEditKey(on ? l.name : null)}
            onSaved={(rr, name) => {
              client.setQueryData(["maq-llaves", slug], rr);
              if (name) {
                setSaved(name);
                setRestart(rr.reiniciar ?? []);
              }
            }}
          />
        ))}
      </div>
      <p className="mq-note">{w.keysNote}</p>
    </>
  );
};

// ---- a copy's server

export const ServerBody = ({ slug, c, n, llaves, busy, setEditKey, onOpen, onPedir, act }: BodyProps & { c: Copia }) => {
  const w = W();
  const st = rowState(c);
  const sn = n?.servers[c.id];
  const live = st === "on";
  const log = useQuery({ queryKey: ["maq-bitacora", slug, c.id], queryFn: () => api.bitacoraDe(slug, c.id), refetchInterval: 5000, retry: 0 });
  const lines = log.data?.lines ?? [];
  const failText = errorLine(lines, sn?.line ?? c.error);
  const key = st === "failed" ? missingKey([c.error, ...lines].join("\n"), (llaves?.llaves ?? []).filter((l) => !l.set).map((l) => l.name)) : null;
  const bars = diskBars(sn?.disk ?? null);
  const cache = sn?.disk?.cache ?? 0;
  const mem = size(sn?.mem_bytes ?? null);
  const url = appUrl(c);
  const on = switchOf(c).on;
  return (
    <>
      {st === "failed" && (
        <Call
          tone="bad"
          acts={
            <>
              {key && (
                <B
                  kind="primary"
                  onClick={() => {
                    setEditKey(key);
                    onOpen({ who: "shared", part: "llaves" });
                  }}
                  data-control="poner-la-llave"
                >
                  {w.putKey}
                </B>
              )}
              <B kind={key ? "quiet" : "secondary"} onClick={() => onPedir(w.askFixText(copyName(c), failText ?? c.error ?? ""))} data-control="pedir-arreglo">
                {w.askFix}
              </B>
            </>
          }
        >
          <b>{w.failedT}</b> {key ? w.failedKey(key) : w.failedLog}
        </Call>
      )}
      {st === "outside" && <p className="mq-note">{w.outsideNote}</p>}
      <span className="mq-acts">
        {live && <OpenApp url={url} primary data-control="drawer-abrir-app" />}
        {on ? (
          <>
            {live && (
              <B disabled={!!busy || !c.managed} onClick={() => act(`re:${c.id}`, () => api.copiaAct(slug, c.id, "reiniciar"))} data-control="drawer-reiniciar">
                {w.restart}
              </B>
            )}
            <B disabled={!!busy || !c.managed} onClick={() => act(`sw:${c.id}`, () => api.copiaAct(slug, c.id, "apagar"))} data-control="drawer-apagar">
              {w.turnOff}
            </B>
          </>
        ) : (
          <B kind={st === "failed" ? "secondary" : "primary"} disabled={!!busy || st === "unavailable" || st === "outside"} onClick={() => act(`sw:${c.id}`, () => api.copiaAct(slug, c.id, "encender"))} data-control="drawer-encender">
            {st === "failed" ? w.retry : w.turnOn}
          </B>
        )}
        {/* The phone sheet of a copy that did not start keeps only what fixes it (board MaqMovilFalla). */}
        {!live && <OpenApp url={url} data-control="drawer-abrir-app" {...(st === "failed" ? { "data-phone": "hide" } : {})} />}
      </span>
      <Toggle
        on={c.keep}
        disabled={!!busy || (c.kind === "iniciativa" && !c.made) || (c.kind === "inicio" && !c.managed)}
        onChange={(keep) => act(`keep:${c.id}`, () => api.copiaAct(slug, c.id, "quedarse", { keep }), () => toast.success(keep ? w.keepOn(copyName(c)) : w.keepOff(copyName(c))))}
        data-control="no-apagarla-sola"
        data-phone={st === "failed" ? "hide" : undefined}
      >
        {w.keep}
      </Toggle>
      <div className="mq-figs s4 box" data-phone={st === "failed" ? "hide" : undefined}>
        <Fig label={w.cpu} n={live ? cpuText(sn?.cpu ?? null) : "—"} unit="%" samples={live ? (sn?.cpu_samples ?? []) : undefined} />
        <Fig label={w.mem} n={live && mem ? mem.v : "—"} unit={live && mem ? mem.u : "MB"} samples={live ? (sn?.mem_samples ?? []) : undefined} />
        <Fig label={w.up} n={live ? since(sn?.uptime_s ?? null) : "—"} />
        <Fig label={w.respondsIn} n={live && sn?.response_ms !== null && sn?.response_ms !== undefined ? String(sn.response_ms) : "—"} unit="ms" />
      </div>
      {st !== "failed" && (
        <Sec title={w.diskWhat} aside={sizeText(sn?.disk?.total ?? null)}>
          {bars.length ? (
            <div className="mq-bars">
              {bars.map((b) => (
                <div className="mq-bar" key={b.key}>
                  <span>{b.label}</span>
                  <i>
                    <i style={{ width: `${Math.max(2, b.share)}%` }} />
                  </i>
                  <em>{b.text}</em>
                </div>
              ))}
            </div>
          ) : (
            <p className="mq-note">{w.noFolderYet}</p>
          )}
          {cache > 0 ? (
            <span className="mq-acts">
              <B sm disabled={!!busy} onClick={() => act(`cache:${c.id}`, () => api.borrarCache(slug, c.id).then((x) => void toast.success(w.cacheCleared(sizeText(x.freed_bytes)))))} data-control="borrar-cache">
                {w.clearCache(sizeText(cache))}
              </B>
            </span>
          ) : bars.length ? (
            <p className="mq-note">{w.cacheEmpty}</p>
          ) : null}
        </Sec>
      )}
      <Sec
        title={w.log}
        aside={
          lines.length ? (
            <button type="button" className="mq-b link" onClick={() => void copyText(lines.join("\n"), w.logCopied)} data-control="copiar-registro">
              {w.copyLog}
            </button>
          ) : undefined
        }
      >
        {lines.length ? (
          <pre className="mq-log" tabIndex={0} aria-label={w.log}>
            {lines.slice(-12).map((l, i) => (
              <span key={i} className={/\b(error|missing|exited|fatal|falta|sali[oó])\b/i.test(l) ? "e" : undefined}>
                {l}
                {"\n"}
              </span>
            ))}
          </pre>
        ) : (
          <p className="mq-note">{w.noLines}</p>
        )}
      </Sec>
    </>
  );
};

// ---- a copy's base

export const BaseBody = ({ slug, c, n, busy, onOpen, act }: BodyProps & { c: Copia }) => {
  const w = W();
  const [askWipe, setAskWipe] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  // While the copy starts its base may be being made (Rehacer, a first start): read it once it is up.
  // Nor while Rehacer or Vaciar y sembrar is remaking it.
  const starting = rowState(c) === "starting" || busy === `wipe:${c.id}`;
  const tablas = useQuery<TablesRead>({ queryKey: ["maq-tablas", slug, c.id, starting], queryFn: () => api.tablas(slug, c.id), enabled: !!c.database && !starting, retry: 0, staleTime: 5000 });
  const bn = n?.bases[c.id];
  const t = tablas.data;
  const pending = t?.migrations.pending ?? bn?.migrations?.pending ?? 0;
  const applied = t?.migrations.applied ?? bn?.migrations?.applied ?? 0;
  const heavy = [...(t?.tables ?? [])].sort((a, b) => (b.size_bytes ?? 0) - (a.size_bytes ?? 0) || b.rows - a.rows).slice(0, 6);
  const max = Math.max(1, ...heavy.map((x) => x.size_bytes ?? x.rows));
  const rows = t?.total_rows ?? bn?.rows ?? 0;
  const bsize = size(bn?.size_bytes ?? null);
  const after = (ok: string, fail: string) => (x: { ok: boolean; steps: { tail: string[] }[] }) => {
    if (x.ok) toast.success(ok);
    else toast.error(failedTail(x) ?? fail);
  };
  return (
    <>
      <div className="mq-figs s4 box">
        <Fig label={w.size} n={bsize?.v ?? "—"} unit={bsize?.u ?? ""} />
        <Fig label={w.tablesT} n={num(t?.tables.length ?? bn?.tables)} />
        <Fig label={w.rows} n={num(rows)} />
        <Fig label={w.connections} n={num(bn?.connections)} />
      </div>
      {tablas.isError && <p className="mq-said bad">{errText(tablas.error, w.baseUnreachable)}</p>}
      {pending > 0 ? (
        <Call
          tone="warn"
          acts={
            <B kind="primary" disabled={!!busy} onClick={() => act(`mig:${c.id}`, () => api.migrar(slug, c.id).then(after(w.applied, w.errDo)))} data-control="aplicar-migracion">
              {w.applyBtn(pending)}
            </B>
          }
        >
          <b>{w.pendingT(pending)}</b> {w.pendingWhy}
        </Call>
      ) : t && t.migrations.table && t.migrations.files.length ? (
        <p className="mq-said ok">{w.migOk(applied)}</p>
      ) : null}
      <Sec title={w.heavy} aside={heavy.length ? w.heavyHint : undefined}>
        {t && !heavy.length && <p className="mq-note">{w.noTables}</p>}
        <div className="mq-bars">
          {heavy.map((x) => (
            <button type="button" key={x.name} className="mq-bar tb" onClick={() => onOpen({ who: c.id, part: "filas", table: x.name })} data-tabla={x.name}>
              <span className="mono">{x.name}</span>
              <i>
                <i style={{ width: `${Math.max(2, Math.round(((x.size_bytes ?? x.rows) / max) * 100))}%` }} />
              </i>
              <em>{x.size_bytes !== null && x.size_bytes !== undefined ? sizeText(x.size_bytes) : num(x.rows)}</em>
            </button>
          ))}
        </div>
      </Sec>
      <Sec title={w.testData}>
        <span className="mq-acts">
          <B
            disabled={!!busy}
            onClick={() =>
              act(`seed:${c.id}`, () =>
                api.sembrar(slug, c.id).then((x) => {
                  setSaid(x.ok ? { ok: true, text: w.seeded } : { ok: false, text: failedTail(x) ?? w.seedFail });
                }),
              )
            }
            data-control="sembrar"
          >
            {w.seedBtn}
          </B>
          {said && <span className={`mq-said ${said.ok ? "ok" : "bad"}`}>{said.text}</span>}
        </span>
      </Sec>
      <Danger
        title={w.wipeT}
        acts={
          askWipe ? (
            <>
              <B
                kind="danger"
                disabled={!!busy}
                onClick={() =>
                  c.kind === "inicio"
                    ? act(`wipe:${c.id}`, () => api.vaciarYSembrar(slug, rows, c.id).then(after(w.wiped, w.errDo)), () => setAskWipe(false))
                    : act(`wipe:${c.id}`, () => api.copiaAct(slug, c.id, "rehacer"), () => {
                        setAskWipe(false);
                        toast.success(w.remade);
                      })
                }
                data-control="vaciar-si"
              >
                {c.kind === "inicio" ? w.wipeYesStart(num(rows)) : w.wipeYesIni}
              </B>
              <B kind="quiet" onClick={() => setAskWipe(false)} data-control="vaciar-no">
                {w.keyCancel}
              </B>
            </>
          ) : (
            <B kind="danger" onClick={() => setAskWipe(true)} disabled={c.kind === "iniciativa" && !c.made} data-control="vaciar">
              {c.kind === "inicio" ? w.wipeAskStart : w.wipeAskIni}
            </B>
          )
        }
      >
        {c.kind === "inicio" ? w.wipeStart : w.wipeIni}
      </Danger>
    </>
  );
};

// ---- one table's rows

const PAGE = 8;
export const FilasBody = ({ slug, c, table, n, onOpen }: BodyProps & { c: Copia; table: string }) => {
  const w = W();
  const [offset, setOffset] = useState(0);
  const off = !!n && !n.engine.on;
  const filas = useQuery<RowsRead>({ queryKey: ["maq-filas", slug, c.id, table, offset], queryFn: () => api.filas(slug, table, offset, c.id), enabled: !off, retry: 0, placeholderData: (prev) => prev });
  const d = filas.data;
  const cols = (d?.columns ?? []).slice(0, 5);
  const shown = (d?.rows ?? []).slice(0, PAGE);
  const step = Math.min(PAGE, d?.limit ?? PAGE);
  const end = d ? d.offset + shown.length : 0;
  const more = d ? d.total - end : 0;
  return (
    <>
      <span className="mq-acts">
        <B sm onClick={() => onOpen({ who: c.id, part: "base" })} data-control="filas-volver">
          <ChevronLeft size={14} aria-hidden />
          {w.rowsBack(copyName(c))}
        </B>
      </span>
      {off ? (
        <p className="mq-note">{w.rowsOff}</p>
      ) : filas.isError ? (
        <p className="mq-said bad">{filas.error instanceof ApiError ? errText(filas.error, w.baseUnreachable) : w.baseUnreachable}</p>
      ) : !d ? (
        <p className="mq-note" role="status">
          {w.rowsReading}
        </p>
      ) : !shown.length ? (
        <p className="mq-note">{w.rowsEmpty}</p>
      ) : (
        <>
          <div className="mq-table" role="region" aria-label={w.rowsTitle(table)} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {cols.map((col) => (
                    <th key={col} scope="col">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row, i) => (
                  <tr key={i}>
                    {cols.map((col) => (
                      <td key={col}>{row[col] ?? "—"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {more > 0 && <p className="mq-note">{w.moreRows(more)}</p>}
          {d.hidden.length > 0 && <p className="mq-note">{w.rowsHidden(d.hidden.join(", "))}</p>}
          <div className="mq-pager">
            <B sm disabled={offset === 0 || filas.isFetching} onClick={() => setOffset(Math.max(0, offset - step))} data-control="filas-anteriores">
              {w.rowsPrev}
            </B>
            <span className="mono">{w.rowsRange(d.offset + 1, end, d.total)}</span>
            <B sm disabled={more <= 0 || filas.isFetching} onClick={() => setOffset(offset + step)} data-control="filas-siguientes">
              {w.rowsNext}
            </B>
          </div>
        </>
      )}
    </>
  );
};

