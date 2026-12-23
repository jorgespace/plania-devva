// Marca redesign (canvas «Todo, Mapa y Marca redesign», boards Marca, MarcaCara, MarcaCaraPropia, MarcaMasCaras,
// MarcaPiezas): the six faces as tiles around the original, each drawn in its real place (a tab, a home screen, the
// install prompt, a chat, Compañía) with the picture the repo has (or Plania would make), where it comes from and a
// line on its files; a face opens its drawer: where it comes from (follows the logo, a variant, its own picture), how
// it looks, its files, and why a phone may not show it yet. Before: PLA-I69-2 («el reflejo»), PLA-I69-3, PLA-I66-2.
// Logic: @/lib/marca. Words: @/lib/marca and @/lib/marca-words. Styles: marca-night.css (mn-).
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { logoUrl } from "@/lib/logos";
import {
  FACE_FILES, SURFACE_OF, faceSay, facePicture, fileUrl, madeUrl, markUrl, rowWhy, sentence, shoreState, stampOf, tieOf,
  type Face, type MarcaRead, type MarcaRow, type MarcaWords, type Surface, type Tie,
} from "@/lib/marca";
import { marcaNightWords, type MarcaNightWords } from "@/lib/marca-words";
import { B, Confirm, Dot, Drawer, FileRow, Ic, Sect, Seg, Tag, type FileSt, type Tone } from "./marca-partes";

export const SIX: Face[] = ["nav", "ios", "and", "pwa", "share", "cia"];
type Placed = Exclude<Face, "more">;
const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");
const TIE_TONE: Record<Tie, Tone> = { sigue: "gray", variante: "blue", propia: "violet" };

const Pic = ({ src, className }: { src: string | null; className?: string }) => (src ? <img className={className} src={src} alt="" loading="lazy" /> : <span className={cls("mn-pic-none", className)} aria-hidden />);

/** A face drawn in its real place, with the picture it has. */
export function Place({ w, face, src, logo, title, compact, bg }: { w: MarcaWords; face: Placed; src: string | null; logo: string | null; title: string; compact?: boolean; bg?: string | null }) {
  if (face === "nav")
    return (
      <span className={cls("mn-pl-nav", compact && "c")}>
        <span className="tab"><Pic src={src} className="fav" /><span className="nm">{title}</span><span aria-hidden>×</span></span>
      </span>
    );
  if (face === "ios")
    return (
      <span className="mn-pl-ios">
        <Pic src={src} className="ic" />
        <span>{title}</span>
      </span>
    );
  if (face === "and")
    return (
      <span className="mn-pl-and">
        <Pic src={src} className="ic circ" />
        <Pic src={src} className="ic sq" />
        <Pic src={src} className="ic drop" />
      </span>
    );
  if (face === "pwa")
    return (
      <span className={cls("mn-pl-pwa", compact && "c")}>
        <Pic src={src} className="ic" />
        <span className="tx"><b>{w.install}</b><span>{title}</span></span>
        <span className="go" style={bg ? { color: bg } : undefined}>{w.installGo}</span>
      </span>
    );
  if (face === "share") return <span className={cls("mn-pl-share", compact && "c")}><Pic src={src} /></span>;
  return (
    <span className="mn-pl-cia">
      {logo ? <img src={logo} alt="" /> : <i aria-hidden>{title.slice(0, 1).toUpperCase()}</i>}
      {title}
    </span>
  );
}

/** One face's tile: its name and where it comes from, what it is (not in two columns), its place, its line. */
export function FaceTile({ r, w, nw, face, title, on, compact, onPick }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; face: Placed; title: string; on: boolean; compact: boolean; onPick: (f: Face) => void }) {
  const s = SURFACE_OF[face];
  const tie = s && r.repo === "ok" ? tieOf(r, s) : null;
  const say = faceSay(r, face, nw, w);
  const pic = facePicture(r, face, stampOf(r));
  const logo = r.logo ? logoUrl(r.slug, r.logo) : null;
  return (
    <button type="button" className={cls("mn-face", compact && "c", on && "on")} aria-pressed={on} aria-label={`${w.face[face].name}: ${say.text}`} onClick={() => onPick(face)} data-face={face} data-tone={say.tone}>
      <span className="mn-face-h">
        <b>{w.face[face].name}</b>
        {tie ? <Tag tone={TIE_TONE[tie]}>{w.tie[tie]}</Tag> : face === "cia" ? <Tag>{nw.enPlania}</Tag> : null}
      </span>
      {!compact && <span className="mn-face-w">{w.face[face].what}</span>}
      <span className="mn-face-p">
        <Place w={w} face={face} src={pic?.src ?? null} logo={logo} title={title} compact={compact} bg={r.logo?.theme} />
      </span>
      <span className={cls("mn-face-s", say.tone)}>
        <Dot tone={say.tone} />
        <span>{say.text}</span>
        <Ic n="next" size={14} />
      </span>
    </button>
  );
}

/** Before there is a logo: each face dashed, waiting, with the project's initial. */
export function FaceWaiting({ w, nw, face, title }: { w: MarcaWords; nw: MarcaNightWords; face: Placed; title: string }) {
  return (
    <div className="mn-face wait" data-face={face}>
      <span className="mn-face-h"><b>{w.face[face].name}</b></span>
      <span className="mn-face-w">{w.face[face].what}</span>
      <span className="mn-face-p"><i className={cls("mn-initial", face === "and" && "round")} aria-hidden>{title.slice(0, 1).toUpperCase()}</i></span>
      <span className="mn-face-s gray"><span>{face === "cia" ? w.lane(false) : nw.say.waits}</span></span>
    </div>
  );
}

const SWATCHES = ["#ffffff", "#000000", "#0f766e", "#1f2b5c", "#8c2f39"];
const fileSt = (r: MarcaRead, x: MarcaRow): FileSt => (rowWhy(r, x) === "camino" ? "camino" : x.optional && x.state === "falta" ? "opt" : x.state);
const fileWord = (r: MarcaRead, x: MarcaRow, w: MarcaWords): string => (rowWhy(r, x) === "camino" ? w.camino : x.optional && x.state === "falta" ? w.optional : x.size && x.state === "ok" ? x.size : x.state === "mal" && x.checks.some((c) => c.k === "old_color" && !c.ok) ? w.trip.why.old_color!.toLowerCase() : w.state[x.state]);
const fileNote = (r: MarcaRead, x: MarcaRow, w: MarcaWords): string | undefined => {
  const bad = x.checks.find((c) => !c.ok);
  if (x.state === "mal" && bad && bad.k !== "old_color") return sentence(w.check, bad);
  return x.note ? sentence(w.note, x.note) : undefined;
};
/** A face's files, as rows. */
export const FaceFiles = ({ r, w, rows, onPick }: { r: MarcaRead; w: MarcaWords; rows: MarcaRow[]; onPick?: (f: Face) => void }) => (
  <ul className="mn-files">
    {rows.map((x) => (
      <FileRow key={x.id} st={fileSt(r, x)} name={w.row[x.id].name} sub={x.path ?? w.row[x.id].spec} note={fileNote(r, x, w)} word={fileWord(r, x, w)} onClick={onPick ? () => onPick(x.face) : undefined} data-row={x.id} />
    ))}
  </ul>
);

/** Artist for one surface: three proposals with their tests; one becomes the surface's own picture. */
function useArtistFor(r: MarcaRead, s: Surface, took: (next: MarcaRead) => void) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["marca-marks", r.slug],
    queryFn: () => api.marcaMarks(r.slug),
    refetchInterval: (query) => (query.state.data?.request?.status === "drawing" ? 3000 : false),
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const req = q.data?.request;
  const mine = req && req.hints.surface === s ? req : null;
  const marks = mine?.status === "ready" ? mine.marks.slice(0, 3) : [];
  const picked = marks.find((m) => m.id === pick) ?? marks[0] ?? null;
  const ask = async () => {
    setBusy(true);
    try {
      client.setQueryData(["marca-marks", r.slug], await api.marcaAskMarks(r.slug, { about: "", feel: [], avoid: [], colors: [], images: [], change: text.trim() || null, surface: s }));
      setPick(null);
    } finally {
      setBusy(false);
    }
  };
  const use = async () => {
    if (!mine || !picked) return;
    setBusy(true);
    try { took(await api.marcaUseMarkFor(r.slug, mine.id, picked.id, s)); } finally { setBusy(false); }
  };
  return { mine, marks, picked, text, setText, busy, ask, use, setPick };
}

/** A face's drawer. */
export function FaceDrawer({ r, w, face, title, onClose, took, onOwn, onGo, onStyle, onSend }: { r: MarcaRead; w: MarcaWords; face: Placed; title: string; onClose: () => void; took: (next: MarcaRead) => void; onOwn: (s: Surface) => void; onGo: (f: Face) => void; onStyle: () => void; onSend: (s: Surface | null) => void }) {
  const nw = marcaNightWords();
  const s = SURFACE_OF[face];
  return s ? (
    <SurfaceDrawer key={face} r={r} w={w} nw={nw} face={face} s={s} title={title} onClose={onClose} took={took} onOwn={onOwn} onSend={onSend} />
  ) : (
    <PlainDrawer r={r} w={w} nw={nw} face={face} title={title} onClose={onClose} onGo={onGo} onStyle={onStyle} onSend={onSend} />
  );
}

const rowsOf = (r: MarcaRead, face: Face) => r.rows.filter((x) => x.face === face || (face === "pwa" && x.id === "man" && x.face !== "pwa"));
/** The surface's look: its shapes (or the repo's file beside what it will bring). */
function Look({ r, w, face, cmp, setCmp }: { r: MarcaRead; w: MarcaWords; face: Placed; cmp: boolean; setCmp: (c: boolean) => void }) {
  if (face === "cia") return null;
  const files = FACE_FILES[face];
  const made = r.logo ? madeUrl(r.slug, files.made, stampOf(r)) : null;
  const repo = (() => {
    for (const id of files.rows) {
      const x = r.rows.find((y) => y.id === id);
      if (x?.path && x.state !== "falta" && /\.(png|svg|ico)$/.test(x.path)) return fileUrl(r.slug, x.path, r.commit);
    }
    return null;
  })();
  const shape = (k: string, c: string, src: string | null) => (
    <span key={k} className="mn-shape">
      <Pic src={src} className={c} />
      {w.cajon.shapes[k]}
    </span>
  );
  return (
    <div className="mn-col">
      <Sect label={w.cajon.look} right={<B kind="quiet" sm className="mn-link" onClick={() => setCmp(!cmp)} data-control="marca-comparar">{cmp ? w.cajon.back : w.cajon.compare}</B>} />
      {cmp ? (
        <div className="mn-shapes cmp">
          <span className="mn-shape"><Pic src={repo} className="sq" />{w.cajon.inRepo}</span>
          <Ic n="next" />
          <span className="mn-shape"><Pic src={made} className="sq" />{w.cajon.willBe}</span>
        </div>
      ) : face === "and" ? (
        <div className="mn-shapes">{[shape("circle", "circ", made), shape("squircle", "sq", made), shape("drop", "drop", made)]}</div>
      ) : face === "ios" ? (
        <div className="mn-shapes">{[shape("home", "sq", made), shape("dark", "sq dk", made)]}</div>
      ) : face === "nav" ? (
        <div className="mn-shapes">{[shape("tab", "tab", made), shape("dark", "tab dk", made), shape("google", "g", made)]}</div>
      ) : (
        <div className="mn-shapes wide"><Pic src={made} className={face === "share" ? "og" : "sq"} /></div>
      )}
    </div>
  );
}

/** «¿No lo ves en tu teléfono?»: the five steps a file takes to a phone, and the requests that carried this face. */
function NotSeen({ r, w, face, tie }: { r: MarcaRead; w: MarcaWords; face: Placed; tie: Tie }) {
  const st = shoreState(r, face);
  const rows = rowsOf(r, face);
  const carried = r.requests?.filter((q) => rows.some((x) => q.rows.includes(x.id))) ?? [];
  const steps = [true, !!r.pedido || st.st === "aldia", st.st === "aldia", st.st === "aldia", false];
  return (
    <>
      <div className="mn-col">
        <Sect label={w.cajon.notSeen} />
        <ol className="mn-steps">
          {w.cajon.steps.map((t, i) => (
            <li key={t} className={steps[i] ? "ok" : ""}>{t}{i === 4 ? ` · ${w.cajon.phoneLate}` : ""}</li>
          ))}
        </ol>
      </div>
      <div className="mn-col">
        <Sect label={w.cajon.history} />
        <ul className="mn-hist">
          <li><b>{tie === "sigue" ? w.cajon.hFollows(r.logo?.v ?? 1) : tie === "variante" ? w.cajon.hVariant : w.cajon.hOwn}</b><span>{w.cajon.hNow}</span></li>
          {carried.slice(0, 3).map((q) => (
            <li key={q.key}><b>{w.cajon.hReq(q.rows.length)}</b><span>{new Date(q.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span></li>
          ))}
          {carried.length === 0 && <li className="none"><span>{w.cajon.hNone}</span></li>}
        </ul>
      </div>
    </>
  );
}

function SurfaceDrawer({ r, w, nw, face, s, title, onClose, took, onOwn, onSend }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; face: Placed; s: Surface; title: string; onClose: () => void; took: (next: MarcaRead) => void; onOwn: (s: Surface) => void; onSend: (s: Surface | null) => void }) {
  const tie = tieOf(r, s);
  const entry = r.surfaces?.[s];
  const [bg, setBg] = useState<string | null>(entry?.mode === "variante" ? entry.bg : r.logo?.theme ?? "#0f766e");
  const [scale, setScale] = useState<number>(entry?.mode === "variante" ? entry.scale : 70);
  const [busy, setBusy] = useState(false);
  const [cmp, setCmp] = useState(false);
  const [seen, setSeen] = useState(false);
  // «Imagen propia» opens its choices here (upload, or Artist); the surface changes once a picture is chosen.
  const [wantOwn, setWantOwn] = useState(false);
  const client = useQueryClient();
  const art = useArtistFor(r, s, took);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // The switch moves at once; the read that comes back from the server confirms it.
  const optimistic = (mode: Tie) =>
    client.setQueryData<MarcaRead>(["marca", r.slug], (old) => {
      if (!old) return old;
      const next = { ...(old.surfaces ?? {}) };
      if (mode === "sigue") delete next[s];
      else next[s] = { ...(next[s] ?? { file: null }), mode: mode as "variante", bg, scale, knot: false };
      return { ...old, surfaces: next };
    });
  // A recipe change is saved a moment after the last move, so dragging the size does not send every step.
  const saveVariant = (next: { bg: string | null; scale: number }) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setBusy(true);
      try { took(await api.marcaVariant(r.slug, s, next)); } finally { setBusy(false); }
    }, 350);
  };
  const setTie = async (t: Tie) => {
    if (t === "propia") { setWantOwn(true); return; }
    setWantOwn(false);
    if (t === tie) return;
    setBusy(true);
    try {
      if (t === "sigue") { optimistic("sigue"); took(await api.marcaSurfaceReset(r.slug, s)); }
      else { optimistic("variante"); took(await api.marcaVariant(r.slug, s, { bg, scale })); }
    } finally {
      setBusy(false);
    }
  };
  const own = tie === "propia" || wantOwn;
  const name = w.solo.name[s];
  const st = shoreState(r, face);
  const colors = [...new Set([...(r.logo?.colors ?? []).slice(0, 2), ...SWATCHES])].slice(0, 6);
  const foot = own ? (
    <>
      <B kind="primary" disabled={!art.picked || art.busy} onClick={() => void art.use()} data-control="marca-usar-marca-cara">{nw.useOn(name)}</B>
      <B disabled={art.busy || art.mine?.status === "drawing"} onClick={() => void art.ask()} data-control="marca-artist-cara"><Ic n="wand" />{w.artist.ask}</B>
    </>
  ) : (
    <>
      <B kind="primary" disabled={st.st !== "llevar" || !!r.pedido} onClick={() => onSend(tie === "sigue" ? null : s)} data-control="marca-cara-al-repo">{nw.put}</B>
      <B kind="quiet" aria-label={nw.notSeenLabel} aria-expanded={seen} onClick={() => setSeen((x) => !x)} data-control="marca-no-lo-ves">{nw.notSeen}</B>
    </>
  );
  return (
    <Drawer title={w.face[face].name} sub={nw.sub[face]} onClose={onClose} closeLabel={w.cajon.close} foot={foot} data-cajon={face}>
      {entry?.knot && (
        <Confirm
          title={w.knot.text}
          acts={
            <>
              <B sm onClick={async () => took(await api.marcaSurfaceReset(r.slug, s))} data-control="marca-nudo-seguir">{w.knot.follow}</B>
              <B sm onClick={async () => took(await api.marcaSurfaceKeep(r.slug, s))} data-control="marca-nudo-mantener">{w.knot.keep}</B>
              <B sm kind="quiet" onClick={() => onOwn(s)} data-control="marca-nudo-otra">{w.knot.another}</B>
            </>
          }
        >
          <span className="mn-knot">
            <Pic src={madeUrl(r.slug, FACE_FILES[face as "nav"].made, stampOf(r))} className="sq" />
            <span>{nw.ownMade}</span>
          </span>
        </Confirm>
      )}
      <div className="mn-col">
        <Sect label={w.cajon.from} />
        <Seg label={w.cajon.from} value={own ? "propia" : tie} opts={(["sigue", "variante", "propia"] as Tie[]).map((t) => [t, w.tie[t]!])} onPick={(t) => void setTie(t)} disabled={busy} />
        {!own && <p className="mn-p">{w.tieSay[tie]}</p>}
        {wantOwn && tie !== "propia" && <p className="mn-p">{w.tieSay.propia} {w.cajon.ownUntil}</p>}
        {tie === "variante" && !wantOwn && (
          <>
            <div className="mn-fondo" role="radiogroup" aria-label={w.cajon.bg}>
              <span className="k">{w.cajon.bg}</span>
              {colors.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={bg === c} aria-label={c} className="mn-swb" style={{ background: c }} onClick={() => { setBg(c); saveVariant({ bg: c, scale }); }} />
              ))}
              <span className="mn-hint">{w.cajon.fromLogo}</span>
            </div>
            <label className="mn-range">
              <span className="k">{w.cajon.size}</span>
              <input type="range" min={40} max={100} value={scale} onChange={(e) => { const v = Number(e.target.value); setScale(v); saveVariant({ bg, scale: v }); }} />
              <b>{scale} %</b>
            </label>
            {busy && <span className="mn-hint" role="status">{w.cajon.saving}</span>}
          </>
        )}
        {own && <B sm className="mn-self-start" onClick={() => onOwn(s)} data-control="marca-propia-subir"><Ic n="upload" />{w.cajon.upload}</B>}
      </div>
      {own ? (
        <div className="mn-col">
          <Sect label={nw.ask(name)} />
          <input className="mn-input" value={art.text} onChange={(e) => art.setText(e.target.value)} placeholder={nw.askPh} aria-label={nw.askPh} maxLength={200} />
          {art.mine?.status === "drawing" && <p className="mn-hint" role="status">{w.artist.drawing}</p>}
          {art.mine?.status === "failed" && <p className="mn-hint" role="status">{w.artist.failed}</p>}
          {art.marks.length > 0 && art.mine && (
            <div className="mn-props">
              {art.marks.map((m) => {
                const n = [m.tests.small.ok, m.tests.circle.ok, m.tests.contrast.ok].filter(Boolean).length;
                return (
                  <button key={m.id} type="button" className={cls("mn-prop", art.picked?.id === m.id && "on")} aria-pressed={art.picked?.id === m.id} onClick={() => art.setPick(m.id)} data-mark={m.id}>
                    <img src={markUrl(r.slug, art.mine!.id, m.tile)} alt={m.name} />
                    <span className={n === 3 ? "" : "am"}>{w.artist.tests(n)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <Look r={r} w={w} face={face} cmp={cmp} setCmp={setCmp} />
      )}
      <div className="mn-col">
        <Sect label={w.cajon.files} right={<span className="mn-hint">{nw.willBring}</span>} />
        <FaceFiles r={r} w={w} rows={rowsOf(r, face)} />
      </div>
      {seen && <NotSeen r={r} w={w} face={face} tie={tie} />}
      <p className="mn-note">{w.cajon[face as "and"]}</p>
      <span hidden>{title}</span>
    </Drawer>
  );
}

function PlainDrawer({ r, w, nw, face, title, onClose, onGo, onStyle, onSend }: { r: MarcaRead; w: MarcaWords; nw: MarcaNightWords; face: Placed; title: string; onClose: () => void; onGo: (f: Face) => void; onStyle: () => void; onSend: (s: Surface | null) => void }) {
  const [cmp, setCmp] = useState(false);
  const [seen, setSeen] = useState(false);
  const st = shoreState(r, face);
  return (
    <Drawer
      title={w.face[face].name}
      sub={nw.sub[face]}
      onClose={onClose}
      closeLabel={w.cajon.close}
      data-cajon={face}
      foot={
        <>
          <B kind="primary" disabled={st.st !== "llevar" || !!r.pedido} onClick={() => onSend(null)} data-control="marca-cara-al-repo">{nw.put}</B>
          <B kind="quiet" aria-label={nw.notSeenLabel} aria-expanded={seen} onClick={() => setSeen((x) => !x)} data-control="marca-no-lo-ves">{nw.notSeen}</B>
        </>
      }
    >
      <div className="mn-col">
        <Sect label={w.cajon.from} />
        <p className="mn-p">{w.cajon[face as "pwa"]}</p>
        {face === "pwa" && <B sm className="mn-self-start" onClick={() => onGo("and")} data-control="marca-ir-android">{w.cajon.goAndroid}</B>}
        {face === "share" && <B sm className="mn-self-start" onClick={onStyle} data-control="marca-ir-estilo">{w.cajon.goStyle}</B>}
      </div>
      <Look r={r} w={w} face={face} cmp={cmp} setCmp={setCmp} />
      <div className="mn-col">
        <Sect label={w.cajon.files} right={<span className="mn-hint">{nw.willBring}</span>} />
        <FaceFiles r={r} w={w} rows={rowsOf(r, face)} />
      </div>
      {seen && <NotSeen r={r} w={w} face={face} tie="sigue" />}
      <span hidden>{title}</span>
    </Drawer>
  );
}

/** «Más caras»: a switch per extra surface (and the native app), what Plania found for each, their files. */
export function MasCaras({ r, w, took, onNative, onAll, onClose }: { r: MarcaRead; w: MarcaWords; took: (next: MarcaRead) => void; onNative: (on: boolean) => Promise<void>; onAll: () => void; onClose: () => void }) {
  const nw = marcaNightWords();
  const [busy, setBusy] = useState<string | null>(null);
  const client = useQueryClient();
  const flip = async (k: string, on: boolean) => {
    setBusy(k);
    // The switch moves at once; the read that comes back confirms it.
    client.setQueryData<MarcaRead>(["marca", r.slug], (old) => (old ? (k === "native" ? { ...old, native: on } : { ...old, extras: { ...(old.extras ?? {}), [k]: on } }) : old));
    try {
      if (k === "native") await onNative(on);
      else took(await api.marcaExtras(r.slug, k, on));
    } finally {
      setBusy(null);
    }
  };
  const rows = r.rows.filter((x) => x.face === "more");
  const items = [...(Object.keys(w.extras.items) as (keyof typeof w.extras.items)[]).map((k) => [k, w.extras.items[k], !!r.extras?.[k]] as const), ["native", w.extras.native, r.native] as const];
  return (
    <Drawer title={w.extras.title} sub={nw.more.sub} onClose={onClose} closeLabel={w.cajon.close} data-cajon="more" foot={<B onClick={onAll} data-control="marca-todos-los-archivos"><Ic n="list" />{w.extras.all}</B>}>
      <div className="mn-xtras">
        {items.map(([k, [name, say], on]) => {
          const row = rows.find((x) => ({ avisos: "badge", atajos: "short", capturas: "shots", prueba: "test" } as Record<string, string>)[k] === x.id);
          return (
            <div key={k} className={cls("mn-xtra", on && "on")}>
              <button type="button" role="switch" aria-checked={on} className="mn-switch" disabled={busy === k} onClick={() => void flip(k, !on)} data-control={`marca-extra-${k}`}>
                <span className="tr" aria-hidden />
                <span className="tx">
                  <b>{name}</b>
                  <span>{k === "capturas" ? `${say.replace(/;.*$/, ".")} ${w.extras.stills(r.stills?.narrow ?? 0, r.stills?.wide ?? 0)}` : say}</span>
                  {row && (
                    <em className={row.state}>
                      {row.state === "ok" ? w.state.ok : w.trip.why[rowWhy(r, row) ?? "falta"]}
                      {row.note ? ` · ${sentence(w.note, row.note)}` : ""}
                    </em>
                  )}
                </span>
              </button>
            </div>
          );
        })}
      </div>
      <p className="mn-hint">{w.extras.later}</p>
    </Drawer>
  );
}

/** The dashed strip under the faces: the extra surfaces, which are on, and the way to all the files. */
export function MasStrip({ r, w, compact, onMore, onAll }: { r: MarcaRead; w: MarcaWords; compact: boolean; onMore: () => void; onAll: () => void }) {
  const nw = marcaNightWords();
  const all: [string, string, boolean][] = [...(Object.keys(w.extras.items) as (keyof typeof w.extras.items)[]).map((k) => [k, w.extras.items[k][0], !!r.extras?.[k]] as [string, string, boolean]), ["native", nw.more.native, r.native]];
  const shown = compact ? all.filter(([, , on]) => on) : all;
  const off = all.filter(([, , on]) => !on).length;
  return (
    <section className={cls("mn-strip", compact && "c")} aria-label={nw.more.title}>
      <button type="button" className="mn-strip-b" onClick={onMore} data-control="marca-mas-caras">
        <span className="mn-strip-t">
          <b>{nw.more.title}</b>
          {!compact && <span>{nw.more.lead}</span>}
        </span>
        <span className="mn-strip-tags">
          {shown.map(([k, n, on]) => <Tag key={k} tone={on ? "green" : "gray"} dot={on ? "green" : "off"}>{n}</Tag>)}
          {compact && off > 0 && <Tag>{nw.more.off(off)}</Tag>}
        </span>
      </button>
      {compact ? <B sm onClick={onMore}>{nw.open}</B> : <B sm onClick={onAll} data-control="marca-todos-los-archivos"><Ic n="list" />{w.extras.all}</B>}
    </section>
  );
}

