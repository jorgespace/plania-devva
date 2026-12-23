// PLA-I69-6: Marca → Historial. Everything the brand has been in one list (logo, style, voice and name, requests to
// Taller), newest first, with a filter. A line picked shows next to today's: the two logos, the two sample apps with
// what changed, the two voices; «Volver a esta» brings it back as a new version (nothing is deleted). A request shows
// where it stands and its PR. Logic and words: @/lib/historial. Styles: marca-night.css (mn-hi-).
// Redesign (canvas «Todo, Mapa y Marca redesign», board MarcaHistorial): filter pills, one card per line, and the
// line picked opens in the drawer at the right, «Entonces» beside «Hoy» with a table of what differs.
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { estiloWords, family } from "@/lib/estilo";
import { entries, historialWords, runs, styleDiff, voiceDiff, type Entry, type Lane } from "@/lib/historial";
import { versionUrl } from "@/lib/marca";
import { guideOf, vozWords } from "@/lib/voz";
import { Sample, useFonts } from "./marca-estilo";
import { ReadError } from "./parts";
import { B, Drawer, Empty, Skel, Swatch, Tag } from "./marca-partes";

export function Historial({ slug, title, tabs }: { slug: string; title: string; tabs?: ReactNode }) {
  const w = historialWords();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ["marca-historial", slug], queryFn: () => api.marcaHistorial(slug), staleTime: 10_000 });
  const [lane, setLane] = useState<Lane | "todo">("todo");
  const [sel, setSel] = useState<string | null>(null);
  const [openRuns, setOpenRuns] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);
  const h = q.data;
  const fontsOf = h ? [...new Set(h.style.flatMap((s) => [s.style.head, s.style.body]))] : [];
  useFonts(fontsOf);
  const ew = estiloWords();
  const vw = vozWords();
  const top = <div className="mn-top">{tabs}</div>;
  if (q.isError && !h) return <>{top}<ReadError what={w.readError} onRetry={() => void q.refetch()} /></>;
  if (!h)
    return (
      <>
        {top}
        <div className="mn-hi-list" role="status" aria-busy="true" aria-label={w.loading}>{[0, 1, 2, 3].map((i) => <Skel key={i} className="hrow" />)}</div>
      </>
    );
  const list = entries(h, lane);
  const picked = list.find((e) => e.id === sel) ?? null;
  const laneName = (l: Lane) => w.lanes[l]!;
  const back = async (e: Entry) => {
    setBusy(true);
    try {
      if (e.lane === "logo") client.setQueryData(["marca", slug], await api.marcaGoBack(slug, e.v.v));
      if (e.lane === "estilo") client.setQueryData(["estilo", slug], await api.marcaEstiloBack(slug, e.v));
      if (e.lane === "voz") client.setQueryData(["voz", slug], await api.marcaVozBack(slug, e.v));
      void client.invalidateQueries({ queryKey: ["marca", slug] });
      await q.refetch();
      setSel(null);
      toast(w.goneBack(laneName(e.lane), e.lane === "logo" ? e.v.v : e.lane === "pedido" ? 0 : e.v));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const curStyle = h.style.find((s) => s.current)?.style ?? null;
  const curVoice = h.voice.find((s) => s.current)?.voice ?? null;
  const curLogo = h.logo.find((v) => v.active) ?? null;
  const logoNow = curLogo ? versionUrl(slug, curLogo.v) : null;
  // The voice that led when a line was made: «La guía de entonces».
  const voiceAt = (at: string) => h.voice.filter((v) => v.at <= at).sort((a, b) => (a.at < b.at ? 1 : -1))[0]?.voice ?? null;
  const tone = (l: Lane) => (l === "logo" ? "blue" : l === "pedido" ? "amber" : "violet");
  const state = (e: Entry) => (e.current ? <Tag tone="green">{w.current}</Tag> : "keep" in e && e.keep ? <Tag title={w.keptWhy}>{w.kept}</Tag> : null);
  const row = (e: Entry) => (
    <button type="button" className="mn-hrow" aria-pressed={sel === e.id} onClick={() => { setSel(e.id); setGuide(false); }} data-entry={e.id}>
      <span className="ln"><Tag tone={tone(e.lane === "voz" ? "estilo" : e.lane)}>{w.lanes[e.lane === "voz" ? "estilo" : e.lane]}</Tag></span>
      <span className="wh">
        {e.lane === "logo" && (
          <>
            <img src={versionUrl(slug, e.v.v)} alt="" />
            <b>{w.vShort(e.v.v)}</b>
            <span>{w.source[e.v.source] ?? e.v.source}</span>
          </>
        )}
        {e.lane === "estilo" && (
          <>
            <StyleChip s={e.style} />
            <b>{w.vShort(e.v)}</b>
          </>
        )}
        {e.lane === "voz" && <b>{w.tratoRow(vw.tratos[e.voice.trato] ?? e.voice.trato)}</b>}
        {e.lane === "pedido" && (
          <>
            <b>{e.r.title}</b>
            <span>{w.kinds[e.r.kind]}</span>
          </>
        )}
      </span>
      {e.lane === "pedido" ? <Tag tone={DONE.has(e.r.status) ? "green" : e.r.status === "Won't do" ? undefined : "violet"}>{w.status[e.r.status] ?? e.r.status}</Tag> : state(e)}
      <span className="at">{w.whenShort(e.at)}</span>
    </button>
  );
  const canBack = (p: Entry) =>
    p.lane !== "pedido" && !p.current && !(p.lane === "estilo" && curStyle && !styleDiff(p.style, curStyle).length) && !(p.lane === "voz" && curVoice && !voiceDiff(p.voice, curVoice).length);
  const thenVoice = picked && picked.lane !== "pedido" && picked.lane !== "logo" ? (picked.lane === "voz" ? picked.voice : voiceAt(picked.at)) : null;
  return (
    <div className="mn-hi" data-historial={slug}>
      {top}
      <div className="mn-rail" role="radiogroup" aria-label={w.lanesLabel}>
        {(["todo", "logo", "estilo", "voz", "pedido"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={lane === k} className={`mn-pill${lane === k ? " on" : " quiet"}`} onClick={() => { setLane(k); setSel(null); }} data-control={`historial-${k}`}>
            {w.lanes[k]}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <div className="mn-center"><Empty icon="history" title={w.lanes[lane]!} text={w.empty} /></div>
      ) : (
        <ol className="mn-hi-list" aria-label={w.lanes[lane]}>
          {/* PLA-130: runs of quick versions fold into one row; the current and kept ones stand alone. */}
          {runs(list).map((x) =>
            "run" in x ? (
              <li key={x.id}>
                <button type="button" className="mn-hrow" aria-expanded={openRuns.has(x.id)} onClick={() => setOpenRuns((o) => { const n = new Set(o); if (n.has(x.id)) n.delete(x.id); else n.add(x.id); return n; })} data-run={x.id}>
                  <span className="ln"><Tag tone="violet">{w.lanes.estilo}</Tag></span>
                  <span className="wh">
                    {x.items[0]!.lane === "estilo" && <StyleChip s={x.items[0]!.style} />}
                    <b>{w.run(x.items.length)}</b>
                    <span className="lk">{openRuns.has(x.id) ? w.runClose : w.runOpen}</span>
                  </span>
                  <span className="at">{w.span(x.from, x.to)}</span>
                </button>
                {openRuns.has(x.id) && <ol className="mn-hi-sub">{x.items.map((e) => <li key={e.id}>{row(e)}</li>)}</ol>}
              </li>
            ) : (
              <li key={x.id}>{row(x)}</li>
            ),
          )}
        </ol>
      )}
      {picked && (
        <Drawer
          title={picked.lane === "pedido" ? picked.r.title : picked.lane === "voz" ? w.tratoRow(vw.tratos[picked.voice.trato] ?? picked.voice.trato) : w.version(laneName(picked.lane), picked.lane === "logo" ? picked.v.v : picked.v)}
          badge={picked.lane === "pedido" ? <Tag tone="violet">{w.status[picked.r.status] ?? picked.r.status}</Tag> : state(picked) ?? undefined}
          sub={`${w.when(picked.at)}${"keep" in picked && picked.keep ? ` · ${w.keptWhy}` : ""}`}
          onClose={() => setSel(null)}
          closeLabel={w.runClose}
          data-cajon="historial"
          foot={
            canBack(picked) || thenVoice || (picked.lane === "pedido" && picked.r.pr) ? (
              <>
                {canBack(picked) && <B kind="primary" disabled={busy} onClick={() => void back(picked)} data-control="historial-volver">{w.goBack}</B>}
                {thenVoice && <B kind="quiet" aria-pressed={guide} onClick={() => setGuide((g) => !g)} data-control="historial-guia">{w.guide}</B>}
                {picked.lane === "pedido" && picked.r.pr && <a className="mq-b" href={picked.r.pr} target="_blank" rel="noreferrer">{w.pr}</a>}
              </>
            ) : undefined
          }
        >
          {picked.lane === "logo" && (
            <div className="mn-hi-two">
              <div className="mn-col"><span className="mn-mono">{w.then}</span><span className="mn-hi-logo"><img src={versionUrl(slug, picked.v.v)} alt="" /></span></div>
              <div className="mn-col"><span className="mn-mono">{w.now}</span><span className="mn-hi-logo">{logoNow ? <img src={logoNow} alt="" /> : null}</span></div>
            </div>
          )}
          {picked.lane === "estilo" && (
            <>
              <div className="mn-hi-two">
                <div className="mn-col"><span className="mn-mono">{w.then}</span><Sample x={picked.style} dark={false} logo={logoNow} title={title} w={ew} /></div>
                <div className="mn-col"><span className="mn-mono">{w.now}</span>{curStyle ? <Sample x={curStyle} dark={false} logo={logoNow} title={title} w={ew} /> : null}</div>
              </div>
              <Diff rows={curStyle ? styleDiff(picked.style, curStyle) : []} w={w} extra={thenVoice && curVoice ? voiceDiff(thenVoice, curVoice).map((d) => ({ ...d, from: vw.tratos[d.from] ?? d.from, to: vw.tratos[d.to] ?? d.to })) : []} />
            </>
          )}
          {picked.lane === "voz" && <Diff rows={curVoice ? voiceDiff(picked.voice, curVoice).map((d) => ({ ...d, from: vw.tratos[d.from] ?? d.from, to: vw.tratos[d.to] ?? d.to })) : []} w={w} />}
          {picked.lane === "pedido" && <p className="mn-p">{w.kinds[picked.r.kind]}</p>}
          {guide && thenVoice && (
            <div className="mn-col">
              <span className="mn-mono">{w.guide}</span>
              <pre className="mn-hi-guide">{guideOf(vw, thenVoice)}</pre>
            </div>
          )}
          {picked.lane !== "pedido" && !picked.current && <p className="mn-note">{w.backNote}</p>}
        </Drawer>
      )}
    </div>
  );
}

const DONE = new Set(["Merged", "Released", "Done"]);
/** A style in one glance: its two colours and its title letters. */
const StyleChip = ({ s }: { s: { brand: string; accent: string; head: string } }) => (
  <span className="mn-schip" aria-hidden>
    <Swatch c={s.brand} size={20} />
    <Swatch c={s.accent} size={20} />
    <span style={{ fontFamily: family(s.head) }}>Aa</span>
  </span>
);

/** «Entonces» against «Hoy», one row per field that differs. */
function Diff({ rows, w, extra = [] }: { rows: { k: string; from: string; to: string }[]; w: ReturnType<typeof historialWords>; extra?: { k: string; from: string; to: string }[] }) {
  const all = [...rows, ...extra];
  if (!all.length) return <p className="mn-note">{w.same}</p>;
  return (
    <table className="mn-hi-diff">
      <thead>
        <tr><th scope="col"><span className="mn-sr">{w.what}</span></th><th scope="col">{w.then}</th><th scope="col">{w.now}</th></tr>
      </thead>
      <tbody>
        {all.map((r) => (
          <tr key={r.k}><th scope="row">{w.fields[r.k] ?? r.k}</th><td>{r.to}</td><td>{r.from}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
