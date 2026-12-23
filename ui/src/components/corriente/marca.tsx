// Marca redesign (canvas «Todo, Mapa y Marca redesign», boards Marca, MarcaCamino, MarcaAlDia, MarcaSinLogo,
// MarcaOtroLogo, MarcaSinRepo, MarcaLeyendo, MarcaError, MarcaArchivos, MarcaLlevar, MarcaSubir, MarcaArtist,
// MarcaVersiones, MarcaMovil). A project's Marca door: Logo, Estilo and Historial as pills that say where each part
// stands; under Logo, «El original» on the left and its six faces as tiles, each drawn in its real place with a line
// on its files; a face, the files, the extra faces, the versions and «Poner en el repo» open in a drawer that floats
// at the right (a sheet on a phone). Changing the logo (upload, Artist) takes the page with a way back.
// Before: PLA-I66-2 (the door), PLA-I66-3 (upload), PLA-I66-4 (the request), PLA-I66-5 (Artist), PLA-I69-4, PLA-130.
// Logic: @/lib/marca. Words: @/lib/marca, @/lib/marca-words. Styles: marca-night.css (mn-).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { linkTo } from "@/lib/corriente";
import { changesOf, estiloWords } from "@/lib/estilo";
import { logoUrl } from "@/lib/logos";
import {
  agoSay, counts, estiloTabSay, facePicture, faceSay, fileUrl, logoTabSay, marcaDoorSay, marcaWords, markUrl, passesAll, pending, pendingSay, sentence,
  sortedRows, stampOf, startAdjust, testLines, versionUrl, zipUrl,
  type Face, type MarcaRead, type MarcaWords, type MarksRequest, type PixelTests, type Plan, type Staged, type Surface,
} from "@/lib/marca";
import { marcaNightWords, type MarcaNightWords } from "@/lib/marca-words";
import { A, B, Badge, Dot, Drawer, Empty, Facts, Ic, Mono, Notice, Sect, Seg, Skel, Swatch, Tag, type IcName } from "./marca-partes";
import { FaceDrawer, FaceFiles, FaceTile, FaceWaiting, MasCaras, MasStrip, Place, SIX } from "./marca-orilla";
import { Estilo } from "./marca-estilo";
import { Historial } from "./marca-historial";

export const useMarca = (slug: string) => useQuery({ queryKey: ["marca", slug], queryFn: () => api.marca(slug), staleTime: 30_000, refetchInterval: 60_000 });
const useEstiloRead = (slug: string, on = true) => useQuery({ queryKey: ["estilo", slug], queryFn: () => api.marcaEstilo(slug), staleTime: 30_000, enabled: on });
const errText = (e: unknown) => (e instanceof ApiError ? String(e.detail.message ?? e.code) : String(e));
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

// PLA-130: Voz y nombre left Marca; its form of address lives in Estilo.
const DOORS = ["caras", "estilo", "historial"] as const;
type Door = (typeof DOORS)[number];
type Open = { k: "face"; face: Exclude<Face, "more"> } | { k: "files" } | { k: "more" } | { k: "versions" } | { k: "llevar"; surface: Surface | null } | null;
const WIDTH = (o: Open): 400 | 500 | 600 => (o?.k === "files" ? 500 : o?.k === "llevar" ? 600 : 400);

/** The count on Marca's door in the project bar: «4 POR LLEVAR», «EN CAMINO», «COMPLETA» (shares the door's read). */
export function MarcaCount({ slug }: { slug: string }) {
  const q = useMarca(slug);
  const say = marcaDoorSay(q.data);
  if (!say) return null;
  return <span className={`n${say === marcaNightWords().door.done ? " ok" : ""}`}>{say}</span>;
}

export function Marca({ p }: { p: { slug: string; title: string } }) {
  const w = marcaWords();
  const nw = marcaNightWords();
  const q = useMarca(p.slug);
  const client = useQueryClient();
  // PLA-I69-4: Marca's own doors, kept in the address as ?m=. An old link to Voz y nombre opens Estilo.
  const [params, setParams] = useSearchParams();
  const asked = params.get("m") === "voz" ? "estilo" : params.get("m");
  const door: Door = DOORS.includes(asked as Door) ? (asked as Door) : "caras";
  const goDoor = (d: Door) => {
    const next = new URLSearchParams(params);
    if (d === "caras") next.delete("m");
    else next.set("m", d);
    setParams(next, { replace: true });
  };
  const [open, setOpen] = useState<Open>(null);
  const [uploading, setUploading] = useState(false);
  const [drawing, setDrawing] = useState(false);
  // PLA-122: a surface's own picture, made in the upload view for that surface only.
  const [soloFor, setSoloFor] = useState<Surface | null>(null);
  // PLA-130: «Revisar el repo ahora» says it is reading, then that it finished (or failed).
  const [reread_, setReread] = useState<"idle" | "busy" | "done">("idle");
  const rereadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (rereadTimer.current) clearTimeout(rereadTimer.current); }, []);
  const est = useEstiloRead(p.slug);
  const took = (next: MarcaRead) => {
    client.setQueryData(["marca", p.slug], next);
    void client.invalidateQueries({ queryKey: ["logos"] });
    void client.invalidateQueries({ queryKey: ["marca-versions", p.slug] });
  };
  const reread = async () => {
    if (rereadTimer.current) clearTimeout(rereadTimer.current);
    setReread("busy");
    const t0 = Date.now();
    try {
      const next = await api.marca(p.slug, true);
      // A read from the cache answers in a blink; hold the working state long enough to be seen.
      await new Promise((ok) => setTimeout(ok, Math.max(0, 700 - (Date.now() - t0))));
      client.setQueryData(["marca", p.slug], next);
      const c = counts(next.rows);
      toast.success(w.rereadToast(c.ok, c.missing + c.wrong + c.old));
      setReread("done");
      rereadTimer.current = setTimeout(() => setReread("idle"), 4000);
    } catch (e) {
      setReread("idle");
      toast.error(w.rereadFailed(errText(e)));
    }
  };
  const r = q.data;
  const e = est.data;
  const tabs = (
    <Tabs
      door={door}
      onGo={(d) => { setOpen(null); goDoor(d); }}
      logo={logoTabSay(r)}
      estilo={r?.logo && r.repo === "ok" && e ? estiloTabSay(changesOf(e.base, e.repo, e.start).length, !!e.pedido, nw) : null}
      nw={nw}
    />
  );
  if (q.isError && !r)
    return (
      <div className="mn nv-page" data-marca={p.slug} data-state="error">
        <div className="mn-top">{tabs}</div>
        <div className="mn-center">
          <Empty icon="alert" tone="red" title={nw.error.title} text={nw.error.text} acts={<B kind="primary" onClick={() => void q.refetch()} data-control="marca-reintentar"><Ic n="refresh" />{nw.error.retry}</B>} />
        </div>
      </div>
    );
  if (!r)
    return (
      <div className="mn nv-page" data-marca={p.slug} data-state="leyendo">
        <div className="mn-top">{tabs}<span className="mn-top-r mn-reading">{nw.reading}</span></div>
        <div className="mn-main" role="status" aria-busy="true" aria-label={w.loading}>
          <Skel className="orig" />
          <div className="mn-right">
            <div className="mn-faces">{SIX.map((f) => <Skel key={f} className="face" />)}</div>
            <Skel className="strip" />
          </div>
        </div>
      </div>
    );
  if (drawing) return <Generate p={p} w={w} nw={nw} onBack={() => setDrawing(false)} onUsed={(next) => { took(next); setDrawing(false); toast(w.gen.used); }} />;
  if (uploading) return <Upload p={p} r={r} w={w} nw={nw} onBack={() => setUploading(false)} onUsed={(next) => { took(next); setUploading(false); toast(w.up.saved); }} />;
  if (soloFor)
    return (
      <Upload
        p={p}
        r={r}
        w={w}
        nw={nw}
        surface={soloFor}
        onBack={() => setSoloFor(null)}
        onUsed={(next) => {
          took(next);
          // PLA-124: with an icons request still open, this one waits until that one is accepted.
          if (next.pedido) toast(w.solo.waits(w.solo.name[soloFor], next.pedido.key));
          else {
            toast(w.solo.saved(w.solo.name[soloFor]));
            setOpen({ k: "llevar", surface: soloFor });
          }
          setSoloFor(null);
        }}
      />
    );
  if (door !== "caras")
    return (
      <div className="mn nv-page" data-marca={p.slug} data-door={door}>
        {door === "estilo" && <Estilo slug={p.slug} title={p.title} logo={r.logo ? logoUrl(p.slug, r.logo) : null} tabs={tabs} />}
        {door === "historial" && <Historial slug={p.slug} title={p.title} tabs={tabs} />}
      </div>
    );

  const pend = pending(r);
  const compact = !!open;
  const actions = {
    upload: () => setUploading(true),
    artist: () => setDrawing(true),
    versions: () => setOpen({ k: "versions" }),
    release: async () => took(await api.marcaRelease(p.slug)),
  };
  const checked = (
    <>
      <span className="mn-checked">{w.checked(clock(r.checkedAt))}</span>
      <button type="button" className={cls("mq-ico mn-reread", reread_)} onClick={() => void reread()} disabled={reread_ === "busy"} aria-busy={reread_ === "busy"} aria-label={reread_ === "busy" ? w.rereadBusy : reread_ === "done" ? w.rereadDone : w.reread} title={reread_ === "busy" ? w.rereadBusy : reread_ === "done" ? w.rereadDone : w.reread} data-control="marca-revisar" data-reread={reread_}>
        <Ic n={reread_ === "done" ? "check" : "refresh"} />
      </button>
    </>
  );
  const sayWhy = pend.files ? pendingSay(pend, w) : "";
  const trip = r.trip && !r.trip.cancelled ? r.trip : null;
  const drawer =
    open?.k === "face" ? (
      <FaceDrawer r={r} w={w} face={open.face} title={p.title} onClose={() => setOpen(null)} took={took} onOwn={(s) => setSoloFor(s)} onGo={(f) => setOpen(f === "more" ? { k: "more" } : { k: "face", face: f })} onStyle={() => { setOpen(null); goDoor("estilo"); }} onSend={(s) => setOpen({ k: "llevar", surface: s })} />
    ) : open?.k === "more" ? (
      <MasCaras r={r} w={w} took={took} onNative={async (on) => took(await api.marcaNative(p.slug, on))} onAll={() => setOpen({ k: "files" })} onClose={() => setOpen(null)} />
    ) : open?.k === "files" ? (
      <Files r={r} w={w} onClose={() => setOpen(null)} onPick={(f) => setOpen(f === "more" ? { k: "more" } : { k: "face", face: f })} onNative={async (on) => took(await api.marcaNative(p.slug, on))} onSend={() => setOpen({ k: "llevar", surface: null })} />
    ) : open?.k === "versions" ? (
      <Versions r={r} w={w} nw={nw} onClose={() => setOpen(null)} took={took} release={actions.release} />
    ) : open?.k === "llevar" ? (
      <Llevar p={p} w={w} nw={nw} surface={open.surface} onClose={() => setOpen(null)} onSent={(key, next) => { took(next); setOpen(null); toast(w.sheet.sent(key)); }} />
    ) : null;
  const pick = (f: Face) => setOpen((cur) => (f === "more" ? { k: "more" } : f === "cia" ? { k: "files" } : cur?.k === "face" && cur.face === f ? null : { k: "face", face: f }));
  const sel = open?.k === "face" ? open.face : null;
  const faces = r.logo ? SIX : [];
  return (
    <div className={cls("mn nv-page", open && `open w${WIDTH(open)}`)} data-marca={p.slug} data-state={!r.logo ? "sin-logo" : r.repo !== "ok" ? "sin-repo" : r.pedido ? "en-camino" : pend.files ? "por-llevar" : "al-dia"}>
      <div className="mn-top">
        {tabs}
        <div className="mn-top-r">
          {checked}
          {r.repo === "ok" && r.logo && (
            <>
              {trip?.pr && <A sm href={trip.pr} data-control="marca-ver-pr"><Ic n="external" />{w.trip.pr}</A>}
              <a className="mq-b sm" href={zipUrl(p.slug)} download data-control="marca-zip"><Ic n="download" />{w.sheet.zip}</a>
              {r.pedido ? (
                <OnWay r={r} w={w} nw={nw} />
              ) : (
                pend.files > 0 && (
                  <B kind={r.drift ? "secondary" : "primary"} sm onClick={() => setOpen({ k: "llevar", surface: null })} title={sayWhy || undefined} data-control="marca-al-repo">
                    {w.trip.send(pend.files)}
                  </B>
                )
              )}
            </>
          )}
        </div>
      </div>
      {reread_ === "busy" && <div className="mn-line" role="progressbar" aria-label={w.rereadBusy} />}
      {r.drift && (
        <Notice tone="amber" data-drift={r.drift.path} acts={
          <>
            <img className="mn-drift-pic" src={fileUrl(p.slug, r.drift.path, r.commit)} alt="" />
            <B sm className="amber" onClick={async () => took(await api.marcaCandidate(p.slug, r.drift!.path))} data-control="marca-usar-repo">{w.drift.use}</B>
            <B sm kind="quiet" onClick={async () => took(await api.marcaKeep(p.slug, r.drift!.sha))} data-control="marca-mantener">{w.drift.keep}</B>
          </>
        }>
          {nw.drift[0]} <code>{r.drift.path}</code>{nw.drift[1]}
        </Notice>
      )}
      <div className="mn-main">
        <Orig r={r} w={w} nw={nw} title={p.title} actions={actions} />
        <OrigPhone r={r} w={w} nw={nw} title={p.title} actions={actions} />
        <div className="mn-right">
          <div className={cls("mn-faces", compact && "c")}>
            {r.logo
              ? faces.map((f) => <FaceTile key={f} r={r} w={w} nw={nw} face={f as Exclude<Face, "more">} title={p.title} on={sel === f || (f === "cia" && open?.k === "files")} compact={compact} onPick={pick} />)
              : SIX.map((f) => <FaceWaiting key={f} w={w} nw={nw} face={f as Exclude<Face, "more">} title={p.title} />)}
          </div>
          <ul className="mn-rows">
            {(r.logo ? SIX : []).map((f) => <PhoneFace key={f} r={r} w={w} nw={nw} face={f as Exclude<Face, "more">} onPick={pick} />)}
          </ul>
          {!r.logo ? (
            <Notice tone="blue">{nw.noLogoNote}</Notice>
          ) : r.repo !== "ok" ? (
            <div className="mn-notes">
              <Notice tone="blue">{w.noRepo}</Notice>
              {r.folder && (
                <Notice tone="amber" acts={<Link className="mq-b sm amber" to={linkTo({ slug: p.slug, tab: "camino" })} data-control="marca-elegir-carpeta">{w.noRepoLink}</Link>}>
                  {nw.noRepoFolder[0]} <code>{r.folder}</code>{nw.noRepoFolder[1]}
                </Notice>
              )}
            </div>
          ) : (
            (!open || WIDTH(open) === 400) && <MasStrip r={r} w={w} compact={compact} onMore={() => setOpen({ k: "more" })} onAll={() => setOpen({ k: "files" })} />
          )}
        </div>
      </div>
      {r.logo && r.repo === "ok" && <PhoneBar r={r} w={w} nw={nw} slug={p.slug} pend={pend.files} onSend={() => setOpen({ k: "llevar", surface: null })} onReread={() => void reread()} onMore={() => setOpen({ k: "more" })} onAll={() => setOpen({ k: "files" })} />}
      {drawer}
    </div>
  );
}

/** Logo, Estilo, Historial: Marca's first level, each pill with where its part stands. */
function Tabs({ door, onGo, logo, estilo, nw }: { door: Door; onGo: (d: Door) => void; logo: string | null; estilo: string | null; nw: MarcaNightWords }) {
  const say: Record<Door, string | null> = { caras: logo, estilo, historial: null };
  const name = estiloWords().doors as Record<Door, string>;
  return (
    <nav className="mn-tabs" aria-label={nw.parts}>
      {DOORS.map((d) => (
        <button key={d} type="button" className={cls("mn-pill", door === d && "on")} aria-current={door === d ? "page" : undefined} onClick={() => onGo(d)} data-control={`marca-puerta-${d}`}>
          {name[d]}
          {say[d] && <span className={cls("mn-count", door !== d && "away")}>{say[d]}</span>}
        </button>
      ))}
    </nav>
  );
}

/** «En camino» opens the request's six stations, the current one lit. */
function OnWay({ r, w, nw }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(false); } };
    const out = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", esc, true);
    window.addEventListener("mousedown", out);
    return () => { window.removeEventListener("keydown", esc, true); window.removeEventListener("mousedown", out); };
  }, [open]);
  const t = r.trip && !r.trip.cancelled ? r.trip : null;
  const now = Math.min(Math.max(t?.step ?? 0, 0), 5);
  const files = t?.rows.length ?? r.pedido?.rows.length ?? 0;
  return (
    <div className="mn-onway" ref={box}>
      <button type="button" className="mn-pill violet" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} data-pedido={r.pedido?.key} data-control="marca-en-camino">
        <Dot tone="violet" />
        {w.trip.onWay}
      </button>
      {open && (
        <div className="mn-way" role="dialog" aria-label={w.trip.open}>
          <div className="mn-way-h">
            <b>{w.trip.open}</b>
            <Tag tone="violet">{nw.camino.kind}</Tag>
            <span className="mn-hint">{t ? nw.camino.files(files, agoSay(t.at, Date.now(), nw)) : ""}</span>
          </div>
          <ol className="mn-stations" aria-label={w.trip.open}>
            {w.trip.stations.map((s, i) => (
              <li key={s} className={i < now ? "done" : i === now ? "now" : ""} aria-current={i === now ? "step" : undefined}>
                <i aria-hidden />
                {s}
              </li>
            ))}
          </ol>
          <p>{w.trip.waiting[now]}</p>
        </div>
      )}
    </div>
  );
}

type OrigActions = { upload: () => void; artist: () => void; versions: () => void; release: () => Promise<void> };
/** «Cambiar el logo»'s menu: upload, Artist, another from the repo, the versions, let the repo lead. */
function ChangeMenu({ r, w, nw, actions, label, className }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; actions: OrigActions; label: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // The menu opens upward when the window has no room for it under the button.
  const [down, setDown] = useState(false);
  useLayoutEffect(() => {
    if (!open || !box.current || !menu.current) return setDown(false);
    const b = box.current.getBoundingClientRect();
    setDown(b.top < menu.current.offsetHeight + 12);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener("pointerdown", off);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("pointerdown", off); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  const l = r.logo;
  const item = (icon: IcName, name: string, hint: string, fn: () => void | Promise<void>, control: string) => (
    <button type="button" role="menuitem" onClick={() => { setOpen(false); void fn(); }} data-control={control}>
      <Ic n={icon} />
      <span>{name}</span>
      {hint && <small>{hint}</small>}
    </button>
  );
  return (
    <div className={cls("mn-change", className)} ref={box}>
      <B className="mn-change-b" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-control="marca-cambiar">
        {label}
      </B>
      {open && (
        <div className={cls("mn-menu", down && "down")} role="menu" ref={menu}>
          {item("upload", w.menu.upload, w.menu.uploadHint, actions.upload, "marca-subir")}
          {item("wand", w.gen.menu, nw.menuHint.artist, actions.artist, "marca-artist")}
          {r.candidates.length > 0 && item("folder", w.menu.repo, w.menu.repoHint(r.candidates.length), actions.versions, "marca-del-repo")}
          {l && l.versions > 1 && item("history", w.menu.versions, w.menu.versionsHint(l.versions), actions.versions, "marca-versiones")}
          {l?.chosen && r.repo === "ok" && (
            <>
              <span className="sep" aria-hidden />
              {item("refresh", w.menu.release, "", actions.release, "marca-que-mande-el-repo")}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** «El original»: the logo everything is made from. */
function Orig({ r, w, nw, title, actions }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; title: string; actions: OrigActions }) {
  const l = r.logo;
  const colors = l ? [...new Set(l.colors.map((c) => c.toLowerCase()))] : [];
  return (
    <section className="mn-orig" aria-label={w.original}>
      <div className="mn-orig-h">
        <Mono>{w.original}</Mono>
        {l && <Tag>{w.version(l.v)}</Tag>}
      </div>
      <div className="mn-stage">
        {l ? <img className={l.variant === "mark" ? "bare" : ""} src={logoUrl(r.slug, l)} alt={title} /> : <i className="mn-initial big" aria-hidden>{title.slice(0, 1).toUpperCase()}</i>}
      </div>
      {l ? (
        <>
          <div className="mn-orig-src">
            <b>{w.source[l.source]}</b>
            <span>{l.path ? <code>{l.path}</code> : null}{l.path ? " · " : ""}{w.variant[l.variant]}</span>
          </div>
          {colors.length > 0 && (
            <div className="mn-orig-colors">
              {colors.map((c) => <Swatch key={c} c={c} />)}
              <span>{w.colors}</span>
            </div>
          )}
          <span className="mn-grow" />
          <Facts rows={[[nw.facts.versions, nw.facts.saved(l.versions)], ...(l.at ? ([[nw.facts.changed, w.when(l.at)]] as [string, string][]) : [])]} />
          <ChangeMenu r={r} w={w} nw={nw} actions={actions} label={<>{w.change}<Ic n="down" size={14} /></>} />
        </>
      ) : (
        <>
          <div className="mn-orig-src">
            <b>{w.noOriginal}</b>
            <span className="soft">{w.noOriginalLead}</span>
          </div>
          <span className="mn-grow" />
          <div className="mn-orig-acts">
            <B kind="primary" onClick={actions.upload} data-control="marca-subir"><Ic n="upload" />{w.menu.upload}</B>
            <B onClick={actions.artist} data-control="marca-artist"><Ic n="wand" />{w.gen.menu}</B>
          </div>
          <span className="mn-hint center">{nw.noLogoHint}</span>
        </>
      )}
    </section>
  );
}

/** A phone: the original in one row, with «Cambiar». */
function OrigPhone({ r, w, nw, title, actions }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; title: string; actions: OrigActions }) {
  const l = r.logo;
  return (
    <section className="mn-orig-ph" aria-label={w.original}>
      {l ? <img className={l.variant === "mark" ? "bare" : ""} src={logoUrl(r.slug, l)} alt={title} /> : <i className="mn-initial" aria-hidden>{title.slice(0, 1).toUpperCase()}</i>}
      <div className="mn-orig-ph-t">
        <span className="r"><Mono>{w.original}</Mono>{l && <Tag>{w.version(l.v)}</Tag>}</span>
        <b>{l ? w.source[l.source] : w.noOriginal}</b>
        {l && l.colors.length > 0 && <span className="r">{[...new Set(l.colors.map((c) => c.toLowerCase()))].map((c) => <Swatch key={c} c={c} size={14} />)}<span className="mn-hint">{w.colors}</span></span>}
      </div>
      {l ? <ChangeMenu r={r} w={w} nw={nw} actions={actions} label={nw.phone.change} className="ph" /> : <B kind="primary" onClick={actions.upload}>{w.menu.upload}</B>}
    </section>
  );
}

/** A phone: one face as a row (its picture, its name and line); it opens its sheet. */
function PhoneFace({ r, w, nw, face, onPick }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; face: Exclude<Face, "more">; onPick: (f: Face) => void }) {
  const pic = facePicture(r, face, stampOf(r));
  const say = faceSay(r, face, nw, w);
  return (
    <li>
      <button type="button" className="mn-row" onClick={() => onPick(face)} data-face={face}>
        <span className={cls("mn-row-p", face)}>
          {face === "cia" ? (r.logo ? <img src={logoUrl(r.slug, r.logo)} alt="" /> : null) : pic ? <img src={pic.src} alt="" /> : null}
        </span>
        <span className="mn-row-t">
          <b>{w.face[face].name}</b>
          <span className={say.tone}><Dot tone={say.tone} />{say.text}</span>
        </span>
        <Ic n="next" />
      </button>
    </li>
  );
}

/** A phone: the request's button and «⋯» at the bottom. */
function PhoneBar({ r, w, nw, slug, pend, onSend, onReread, onMore, onAll }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; slug: string; pend: number; onSend: () => void; onReread: () => void; onMore: () => void; onAll: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mn-phbar">
      {r.pedido ? <OnWay r={r} w={w} nw={nw} /> : <B kind="primary" disabled={!pend} onClick={onSend} data-control="marca-al-repo-tel">{pend ? w.trip.send(pend) : nw.tab.done}</B>}
      <button type="button" className="mq-ico big" aria-label={nw.phone.more} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}><Ic n="more" /></button>
      {open && (
        <div className="mn-menu up" role="menu">
          <a role="menuitem" href={zipUrl(slug)} download onClick={() => setOpen(false)}><Ic n="download" /><span>{w.sheet.zip}</span></a>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onReread(); }}><Ic n="refresh" /><span>{w.reread}</span></button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onMore(); }}><Ic n="plus" /><span>{w.extras.title}</span></button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onAll(); }}><Ic n="list" /><span>{w.extras.all}</span></button>
        </div>
      )}
    </div>
  );
}

/** Every icon file in one list; a row opens its face. */
function Files({ r, w, onClose, onPick, onNative, onSend }: { r: MarcaRead; w: MarcaWords; onClose: () => void; onPick: (f: Face) => void; onNative: (on: boolean) => Promise<void>; onSend: () => void }) {
  const [busy, setBusy] = useState(false);
  const n = pending(r).files;
  return (
    <Drawer
      title={w.files}
      badge={<Badge n={r.rows.length} />}
      sub={w.checked(clock(r.checkedAt))}
      width={500}
      onClose={onClose}
      closeLabel={w.cajon.close}
      data-cajon="archivos"
      foot={
        <>
          <button type="button" role="switch" aria-checked={r.native} className="mn-switch grow" disabled={busy} onClick={async () => { setBusy(true); try { await onNative(!r.native); } finally { setBusy(false); } }} data-control="marca-nativo">
            <span className="tr" aria-hidden />
            <span className="tx"><b>{w.native}</b></span>
          </button>
          {n > 0 && !r.pedido && r.logo && <B kind="primary" onClick={onSend} data-control="marca-al-repo-archivos">{w.trip.send(n)}</B>}
        </>
      }
    >
      <FaceFiles r={r} w={w} rows={sortedRows(r.rows)} onPick={onPick} />
    </Drawer>
  );
}

/** The logo's versions, and the logos Plania found in the repo. */
function Versions({ r, w, nw, onClose, took, release }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; onClose: () => void; took: (next: MarcaRead) => void; release: () => Promise<void> }) {
  const q = useQuery({ queryKey: ["marca-versions", r.slug], queryFn: () => api.marcaVersions(r.slug) });
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); try { await fn(); } catch (e) { toast.error(errText(e)); } finally { setBusy(null); } };
  const vs = q.data?.versions ?? [];
  return (
    <Drawer
      title={w.versionsTitle}
      badge={vs.length ? <Badge n={vs.length} /> : undefined}
      sub={nw.versions.sub}
      onClose={onClose}
      closeLabel={w.cajon.close}
      data-cajon="versiones"
      foot={r.logo?.chosen && r.repo === "ok" ? <><B disabled={busy !== null} onClick={() => void run("release", release)} data-control="marca-que-mande-el-repo"><Ic n="refresh" />{w.menu.release}</B><span className="mn-hint">{w.menu.releaseHint}</span></> : undefined}
    >
      <p className="mn-p soft">{nw.versions.lead}</p>
      <ul className="mn-picks">
        {vs.map((v) => (
          <li key={v.v} className={v.active ? "on" : ""} data-version={v.v}>
            <img src={versionUrl(r.slug, v.v)} alt="" className={v.variant === "icon" ? "tile" : ""} />
            <span className="t">
              <span className="r"><b>{w.version(v.v)}</b>{v.active && <Tag tone="blue">{w.active}</Tag>}</span>
              <span>{w.source[v.source]} · {w.when(v.at)}</span>
            </span>
            {!v.active && <B sm disabled={busy !== null} onClick={() => void run(`v${v.v}`, async () => took(await api.marcaGoBack(r.slug, v.v)))}>{w.goBack}</B>}
          </li>
        ))}
      </ul>
      {r.candidates.length > 0 && (
        <div className="mn-col">
          <Sect label={w.repoTitle} right={<span className="mn-hint">{nw.versions.found(r.candidates.length)}</span>} />
          <p className="mn-p">{w.repoLead}</p>
          <ul className="mn-picks">
            {r.candidates.map((c) => (
              <li key={c.path} data-candidate={c.path}>
                <img src={fileUrl(r.slug, c.path, r.commit)} alt="" className={cls("sm", c.variant === "icon" && "tile")} />
                <span className="t"><code>{c.path}</code><span>{w.variant[c.variant]}</span></span>
                {c.inUse ? <Tag tone="green">{w.inUse}</Tag> : <B sm disabled={busy !== null} onClick={() => void run(c.path, async () => took(await api.marcaCandidate(r.slug, c.path)))}>{w.useThis}</B>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Drawer>
  );
}

/** PLA-I66-4: «Poner la marca en el repo»: what changes, file by file, and how it arrives. */
function Llevar({ p, w, nw, surface, onClose, onSent }: { p: { slug: string; title: string }; w: MarcaWords; nw: MarcaNightWords; surface: Surface | null; onClose: () => void; onSent: (key: string, next: MarcaRead) => void }) {
  const [mode, setMode] = useState<"faltan" | "todo">("faltan");
  const plan = useQuery({ queryKey: ["marca-plan", p.slug, mode, surface], queryFn: () => api.marcaPlan(p.slug, mode, surface) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.marcaRequest(p.slug, mode, surface);
      onSent(r.key, r.read);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const pl: Plan | undefined = plan.data?.plan;
  const n = pl ? pl.items.length + pl.edits.length : 0;
  const chg = (op: string, path: string, what: string, k: string) => (
    <li key={k} data-op={op}>
      <i className={op === "+" ? "add" : "mod"} aria-hidden>{op}</i>
      <span className="mn-sr">{op === "+" ? "+" : "~"}</span>
      <code>{path}</code>
      <span>{what}</span>
    </li>
  );
  return (
    <Drawer
      title={w.sheet.title(p.title)}
      sub={pl ? w.sheet.framework[pl.framework] : undefined}
      width={600}
      onClose={onClose}
      closeLabel={w.sheet.cancel}
      data-sheet="marca"
      foot={
        <>
          <B kind="primary" disabled={!pl || n === 0 || busy} aria-busy={busy} onClick={() => void send()} data-control="marca-pedir">{busy ? w.sheet.sending : w.sheet.send}</B>
          <B kind="quiet" onClick={onClose}>{w.sheet.cancel}</B>
          <span className="mn-grow" />
          <span className="mn-foot-say">{pl ? w.sheet.count(n) : ""}</span>
        </>
      }
    >
      <p className="mn-p">{w.sheet.lead}</p>
      {surface ? <Tag tone="blue">{nw.llevar.solo(w.solo.name[surface])}</Tag> : <Seg label={w.sheet.changes} value={mode} opts={[["faltan", w.sheet.faltan], ["todo", w.sheet.todo]]} onPick={setMode} />}
      {!pl ? (
        <p className="mn-hint" role="status">{w.sheet.loading}</p>
      ) : (
        <>
          <div className="mn-col tight">
            <Sect label={w.sheet.changes} right={pl.kept > 0 ? <span className="mn-hint">{w.sheet.kept(pl.kept)}</span> : undefined} />
            <ul className="mn-chg">{pl.items.map((i) => chg(i.op, i.path, w.sheet.file[i.key] ?? "", i.path))}</ul>
          </div>
          {pl.edits.length > 0 && (
            <div className="mn-col tight">
              <Sect label={w.sheet.edits} />
              <ul className="mn-chg">{pl.edits.map((e) => chg("~", e.path, w.sheet.edit[e.what] ?? "", `${e.path}-${e.what}`))}</ul>
            </div>
          )}
        </>
      )}
      <div className="mn-col">
        <Sect label={w.sheet.way} />
        <ol className="mn-how">
          {w.sheet.steps.map(([b, t], i) => (
            <li key={b}><span className="n">{i + 1}</span><b>{b}</b><span>{t}</span></li>
          ))}
        </ol>
      </div>
      {error && <p className="mn-err" role="alert">{error}</p>}
    </Drawer>
  );
}

/** The bar of a view that took the page: «Volver», its title and lead, and its actions. */
const BackBar = ({ title, lead, back, onBack, right }: { title: string; lead: string; back: string; onBack: () => void; right?: ReactNode }) => (
  <div className="mn-backbar">
    <B sm onClick={onBack} data-control="marca-volver"><Ic n="back" />{back}</B>
    <div className="t">
      <h2>{title}</h2>
      <span>{lead}</span>
    </div>
    {right ? <div className="mn-acts">{right}</div> : null}
  </div>
);
const Check = ({ ok, children }: { ok: boolean | "warn"; children: ReactNode }) => (
  <li className={cls("mn-check", ok === true ? "y" : ok === "warn" ? "w" : "n")}>
    <Ic n={ok === true ? "check" : "alert"} size={14} />
    <span>{children}</span>
  </li>
);

/** PLA-I66-3: upload a logo (or a surface's own picture): drop or pick, its checks, fit and background, the six faces. */
function Upload({ p, r, w, nw, onBack, onUsed, surface }: { p: { slug: string; title: string }; r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; onBack: () => void; onUsed: (next: MarcaRead) => void; surface?: Surface }) {
  const [staged, setStaged] = useState<Staged | null>(null);
  const [scale, setScale] = useState(100);
  const [bg, setBg] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ png: string; tests: PixelTests } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [ov, setOv] = useState({ circle: false, iphone: false });
  const input = useRef<HTMLInputElement>(null);
  // PLA-122: a surface's own picture starts from the current original (or its picture) with its size and background.
  useEffect(() => {
    if (!surface) return;
    let live = true;
    setBusy(true);
    api.marcaSurfaceStart(p.slug, surface).then(
      (s) => {
        if (!live) return;
        const own = r.surfaces?.[surface];
        const start = startAdjust(s);
        setStaged(s);
        setScale(own?.scale ?? start.scale);
        setBg(own ? own.bg : start.bg); // PLA-124: an icon with its own background starts on it
        setBusy(false);
      },
      (e) => { if (live) { setError(errText(e)); setBusy(false); } },
    );
    return () => { live = false; };
  }, [p.slug, surface]); // eslint-disable-line react-hooks/exhaustive-deps
  const take = async (file: File) => {
    setError(null);
    setBusy(true);
    setPreview(null);
    try {
      const s = await api.marcaUpload(p.slug, file);
      const start = startAdjust(s);
      setStaged(s);
      setScale(start.scale);
      setBg(start.bg);
    } catch (e) {
      setStaged(null);
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!staged) return;
    const t = setTimeout(() => {
      api.marcaPreview(p.slug, { up: staged.up, scale, bg }).then(setPreview, (e) => setError(errText(e)));
    }, 140);
    return () => clearTimeout(t);
  }, [p.slug, staged, scale, bg]);
  const use = async () => {
    if (!staged) return;
    setBusy(true);
    try {
      onUsed(surface ? await api.marcaSurfaceSet(p.slug, surface, { up: staged.up, name: staged.name, scale, bg }) : await api.marcaUse(p.slug, { up: staged.up, name: staged.name, scale, bg }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const swatches = staged ? [...new Set([...staged.palette, ...(r.logo?.colors ?? []), "#ffffff", "#000000"])].slice(0, 6) : [];
  const img = preview?.png ?? null;
  const mini = (label: string, body: ReactNode, k: string) => (
    <div className="mn-mini" data-uf={k}>
      <span className="l">{label}</span>
      <span className="b">{body}</span>
    </div>
  );
  const ovs = (
    <>
      {ov.circle && <i className="ov circ" aria-hidden />}
      {ov.iphone && <i className="ov sq" aria-hidden />}
    </>
  );
  return (
    <div className="mn nv-page mn-sub" data-marca-subir={p.slug}>
      <BackBar
        title={surface ? w.solo.title(w.solo.name[surface], p.title) : w.up.title(p.title)}
        lead={surface ? w.solo.lead(w.solo.name[surface]) : w.up.lead}
        back={w.up.back}
        onBack={onBack}
        right={<B kind="primary" disabled={!staged || !!staged.block || busy || !preview} onClick={() => void use()} data-control="marca-usar">{surface ? w.solo.use(w.solo.name[surface]) : w.up.use}</B>}
      />
      <div className="mn-up">
        <section className="mn-card mn-up-l" aria-label={w.up.drop}>
          <label
            className={cls("mn-drop", staged && "has", over && "over")}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) void take(f); }}
          >
            {staged ? (
              <>
                <span className="pic">{img ? <img src={img} alt="" /> : null}</span>
                <span className="t"><b>{staged.name}</b><span>{nw.up.fileSay(staged.kind, staged.width, staged.height)}</span></span>
                <B sm onClick={(e) => { e.preventDefault(); input.current?.click(); }}>{w.up.other}</B>
              </>
            ) : (
              <span className="t big"><Ic n="upload" size={22} /><b>{busy ? w.up.reading : w.up.drop}</b><span>{w.up.dropHint}</span></span>
            )}
            <input ref={input} type="file" accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp" className="mn-sr" aria-label={w.up.drop} onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ""; }} data-control="marca-archivo" />
          </label>
          {staged ? (
            <>
              <div className="mn-col tight">
                <Sect label={w.up.checks(staged.name)} />
                <ul className="mn-checks">{staged.checks.map((c, i) => <Check key={i} ok={c.ok}>{sentence(w.upCheck, c)}</Check>)}</ul>
              </div>
              <div className="mn-col">
                <Sect label={nw.up.adjust} />
                <label className="mn-range">
                  <span className="k">{w.cajon.size}</span>
                  <input type="range" min={40} max={100} value={scale} onChange={(e) => setScale(Number(e.target.value))} aria-label={w.up.size} />
                  <b>{scale} %</b>
                </label>
                <div className="mn-fondo" role="radiogroup" aria-label={w.up.background}>
                  <span className="k">{w.up.background}</span>
                  {swatches.map((c) => <button key={c} type="button" role="radio" aria-checked={bg === c} className="mn-swb" style={{ background: c }} aria-label={c} title={c} onClick={() => setBg(c)} />)}
                  <B kind="quiet" sm className="mn-link" aria-pressed={bg === null} onClick={() => setBg(null)}>{w.up.none}</B>
                </div>
              </div>
              {preview?.tests && (
                <div className="mn-col tight">
                  <Sect label={nw.up.tests} />
                  {/* PLA-124: Android's circle is not a test for an iPhone or browser icon of its own. */}
                  <ul className="mn-checks">{testLines(preview.tests, w).filter((_, i) => !(surface && surface !== "android" && i === 1)).map((t, i) => <Check key={i} ok={t.ok}>{t.text}</Check>)}</ul>
                </div>
              )}
              {staged.block && <p className="mn-err">{staged.block}</p>}
            </>
          ) : null}
          {error && <p className="mn-err" role="alert">{error}</p>}
          <span className="mn-grow" />
          <span className="mn-hint">{nw.up.note}</span>
        </section>
        <div className="mn-up-r">
          <div className="mn-rowh">
            <Mono>{nw.up.six}</Mono>
            <span className="mn-grow" />
            <button type="button" className={cls("mn-tag", "btn", ov.circle && "blue")} aria-pressed={ov.circle} onClick={() => setOv((o) => ({ ...o, circle: !o.circle }))}>{w.up.circle}</button>
            <button type="button" className={cls("mn-tag", "btn", ov.iphone && "blue")} aria-pressed={ov.iphone} onClick={() => setOv((o) => ({ ...o, iphone: !o.iphone }))}>{w.up.iphone}</button>
          </div>
          <div className="mn-minis">
            {mini(w.up.faces.tab, <Place w={w} face="nav" src={img} logo={img} title={p.title} />, "tab")}
            {mini(w.up.faces.ios, <span className="mn-ovw sq">{img ? <img src={img} alt="" /> : <i />}{ovs}</span>, "ios")}
            {mini(w.up.faces.and, <span className="mn-ovw circ">{img ? <img src={img} alt="" /> : <i />}{ovs}</span>, "and")}
            {mini(w.up.faces.pwa, <Place w={w} face="pwa" src={img} logo={img} title={p.title} bg={bg} />, "pwa")}
            {mini(w.up.faces.share, <span className="mn-ogmini" style={{ background: bg ?? r.logo?.theme ?? "#12343b" }}>{img ? <img src={img} alt="" /> : null}<b>{p.title}</b></span>, "share")}
            {mini(w.up.faces.cia, <Place w={w} face="cia" src={img} logo={img} title={p.title} />, "cia")}
          </div>
          <div className="mn-rules">
            {w.up.rules.map(([b, t]) => (
              <span key={b}><b>{b}</b><span>{t}</span></span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** PLA-I66-5: Artist's marks: hints and inspiration on the left, six marks with their tests, pick one. */
function Generate({ p, w, nw, onBack, onUsed }: { p: { slug: string; title: string }; w: MarcaWords; nw: MarcaNightWords; onBack: () => void; onUsed: (next: MarcaRead) => void }) {
  const q = useQuery({
    queryKey: ["marca-marks", p.slug],
    queryFn: () => api.marcaMarks(p.slug),
    refetchInterval: (query) => (query.state.data?.request?.status === "drawing" ? 4000 : false),
  });
  const client = useQueryClient();
  // PLA-I69-3: a request made for one surface belongs to that surface's drawer, not to the logo's marks.
  const req: MarksRequest | null = q.data?.request && !q.data.request.hints.surface ? q.data.request : null;
  const [about, setAbout] = useState("");
  const [feel, setFeel] = useState<string[]>([]);
  const [avoid, setAvoid] = useState<string[]>([]);
  const [images, setImages] = useState<{ up: string; name: string; src: string; palette: string[] }[]>([]);
  // PLA-120: colours the owner types (#c48b9f), and what they would change in the next round.
  const [typed, setTyped] = useState<string[]>([]);
  const [change, setChange] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!req) return;
    setAbout((a) => a || req.hints.about);
    setFeel((f) => (f.length ? f : req.hints.feel));
    setAvoid((f) => (f.length ? f : req.hints.avoid));
    setTyped((c) => (c.length ? c : req.hints.colors));
  }, [req?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = [...new Set([...typed, ...images.flatMap((i) => i.palette)].map((c) => c.toLowerCase()))].slice(0, 6);
  const marks = req?.status === "ready" ? req.marks : [];
  const picked = marks.find((m) => m.id === sel) ?? marks.find((m) => passesAll(m.tests)) ?? marks[0] ?? null;
  const ask = async (like?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.marcaAskMarks(p.slug, { about, feel, avoid, colors, images: images.map((i) => i.up), like: like ?? null, change: change.trim() || null });
      setChange("");
      void q.refetch();
      setSel(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const addImage = async (file: File) => {
    setError(null);
    try {
      const s = await api.marcaUpload(p.slug, file);
      setImages((l) => [...l, { up: s.up, name: s.name, src: URL.createObjectURL(file), palette: s.palette }].slice(0, 6));
    } catch (e) {
      setError(errText(e));
    }
  };
  const use = async (id: string) => {
    if (!req) return;
    setBusy(true);
    try {
      onUsed(await api.marcaUseMark(p.slug, req.id, id));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const wordsIn = (list: string[], set: (l: string[]) => void, label: string, kind: "feel" | "avoid") => (
    <label className="mn-field">
      {label}
      <span className="mn-chips">
        {list.map((x) => (
          <button key={x} type="button" className="mn-tag" onClick={(e) => { e.preventDefault(); set(list.filter((y) => y !== x)); }} aria-label={w.gen.remove(x)}>
            {x}<span aria-hidden className="x">×</span>
          </button>
        ))}
        <input
          placeholder={w.gen.wordPh}
          aria-label={label}
          data-control={`marca-${kind}`}
          onKeyDown={(e) => {
            const v = e.currentTarget.value.trim();
            if (e.key === "Enter" && v) {
              e.preventDefault();
              if (!list.includes(v) && list.length < 6) set([...list, v]);
              e.currentTarget.value = "";
            }
          }}
        />
      </span>
    </label>
  );
  // PLA-130: a request that keeps drawing can be stopped, and says when it takes longer than usual.
  const slow = req?.status === "drawing" && Date.now() - Date.parse(req.at) > 5 * 60_000;
  const cancel = async () => {
    if (!req) return;
    try { client.setQueryData(["marca-marks", p.slug], await api.marcaCancelMarks(p.slug, req.id)); toast(w.gen.cancelled); }
    catch (e) { toast.error(errText(e)); }
  };
  const right =
    req?.status === "drawing" ? (
      <>
        <span className="mn-live"><Dot tone="violet" />{slow ? w.gen.slow : w.gen.drawing}</span>
        <B sm onClick={() => void cancel()} data-control="marca-artist-cancelar">{w.gen.cancel}</B>
      </>
    ) : req?.status === "ready" ? (
      <>
        <span className="mn-say">{w.gen.passed(marks.filter((m) => passesAll(m.tests)).length, marks.length)}</span>
        <B sm disabled={busy} onClick={() => void ask()} data-control="marca-otra-tanda"><Ic n="refresh" />{w.gen.again}</B>
      </>
    ) : null;
  return (
    <div className="mn nv-page mn-sub" data-marca-artist={p.slug}>
      <BackBar title={w.gen.title(p.title)} lead={w.gen.lead} back={w.gen.back} onBack={onBack} right={right} />
      <div className="mn-gen">
        <section className="mn-card mn-pistas" aria-label={w.gen.about}>
          <label className="mn-field">
            {w.gen.about}
            <textarea className="mn-input" rows={2} value={about} placeholder={w.gen.aboutPh} onChange={(e) => setAbout(e.target.value)} />
          </label>
          {wordsIn(feel, setFeel, w.gen.feel, "feel")}
          {wordsIn(avoid, setAvoid, w.gen.avoid, "avoid")}
          <div className="mn-field">
            {w.gen.colors}
            <span className="mn-colors" data-colores={colors.join(",")}>
              {colors.map((c) => (
                <button key={c} type="button" className="mn-swb" style={{ background: c }} onClick={() => setTyped((l) => l.filter((x) => x !== c))} aria-label={w.gen.remove(c)} title={c} disabled={!typed.includes(c)} />
              ))}
              {colors.length < 6 && (
                <input
                  className="mn-input"
                  placeholder={w.gen.colorPh}
                  aria-label={w.gen.colors}
                  data-control="marca-color"
                  onKeyDown={(e) => {
                    const v = e.currentTarget.value.trim().toLowerCase();
                    const hex = /^#?[0-9a-f]{6}$/.test(v) ? (v.startsWith("#") ? v : `#${v}`) : null;
                    if (e.key === "Enter" && hex) {
                      e.preventDefault();
                      if (!colors.includes(hex)) setTyped((l) => [...l, hex]);
                      e.currentTarget.value = "";
                    }
                  }}
                />
              )}
            </span>
            <span className="mn-hint">{w.gen.colorsHint}</span>
          </div>
          <div className="mn-field">
            {w.gen.inspiration}
            <span className="mn-insp">
              {images.map((i) => <img key={i.up} src={i.src} alt="" title={i.name} />)}
              {images.length < 6 && <B sm className="add" onClick={() => input.current?.click()} data-control="marca-inspiracion"><Ic n="plus" />{w.gen.add}</B>}
              <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,.svg,image/svg+xml" className="mn-sr" aria-label={w.gen.add} onChange={(e) => { const f = e.target.files?.[0]; if (f) void addImage(f); e.target.value = ""; }} data-control="marca-inspiracion-archivo" />
            </span>
          </div>
          {req?.status === "ready" && <input className="mn-input" value={change} maxLength={200} placeholder={w.gen.changePh} aria-label={w.gen.changePh} onChange={(e) => setChange(e.target.value)} data-control="marca-que-cambiarias" />}
          {error && <p className="mn-err" role="alert">{error}</p>}
          {req?.status === "failed" && <p className="mn-err">{req.why ? w.gen.failedWhy(req.why) : w.gen.failed}</p>}
          <span className="mn-grow" />
          <B className="mn-wide" disabled={busy || req?.status === "drawing"} onClick={() => void ask()} data-control="marca-generar"><Ic n="wand" />{req?.status === "ready" ? w.gen.again : w.gen.go}</B>
        </section>
        <section className="mn-marks-w" aria-label={w.gen.pick}>
          <div className="mn-rowh">
            <Mono>{w.gen.pick}</Mono>
            <span className="mn-grow" />
            <span className="mn-hint">{nw.gen.how}</span>
          </div>
          <div className="mn-marks">
            {marks.length && req
              ? marks.map((m) => {
                  const n = [m.tests.small.ok, m.tests.circle.ok, m.tests.contrast.ok].filter(Boolean).length;
                  const on = picked?.id === m.id;
                  return (
                    <div key={m.id} className={cls("mn-card mn-mark", on && "on")} data-mark={m.id} onClick={() => setSel(m.id)}>
                      <span className="pic"><img src={markUrl(p.slug, req.id, m.tile)} alt="" /></span>
                      <span className="r"><b>{m.name}</b><span className="mn-grow" /><Tag tone={n === 3 ? "green" : "amber"}>{nw.gen.tests(n)}</Tag></span>
                      <span className="idea" title={testLines(m.tests, w).map((t) => t.text).join(" · ")}>{m.idea}</span>
                      <span className="r">
                        <B sm kind={on ? "primary" : "secondary"} disabled={busy} onClick={(e) => { e.stopPropagation(); void use(m.id); }} data-control="marca-usar-marca">{w.gen.use}</B>
                        <B sm kind="quiet" disabled={busy} onClick={(e) => { e.stopPropagation(); void ask(m.id); }} data-control="marca-mas-como-esta">{w.gen.more}</B>
                      </span>
                    </div>
                  );
                })
              : Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className={cls("mn-mark empty", req?.status === "drawing" && "drawing")}>
                    {i === 0 && <span>{req?.status === "drawing" ? w.gen.drawing : w.gen.none}</span>}
                  </div>
                ))}
          </div>
        </section>
      </div>
    </div>
  );
}

