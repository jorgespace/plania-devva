// PLA-I62-5: Pedir (board A3), the building's ask side page as a page. For which project, the request (2000
// characters, pictures by ⌘V, drag or picker), how (Darle forma, Hacerlo ya, Preguntar, each saying where it
// lands), Pedir (⌘↵). Beside it what happens next in the chosen mode, the project's past questions, and a question's
// thread once asked (what the PO read, its short answer, why, where it saw it, «Pedirlo» with its fix).
// The calls are the building's: POST /company/projects/:slug/ask, the pictures after (uploadPedidoImages), and
// GET /company/projects/:slug/consultas (read again every few seconds while one is being answered).
// PLA-I112-1: `panel` lays the same form out for the floating Pedir in a project (pedir-flota.tsx): no picker or
// heading, tabs Nuevo / Lo pedido, and a question's thread in place of the form, so nothing leaves the project.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, uploadPedidoImages, type AskResult, type ConsultaView, type OrgProject } from "@/lib/api";
import { ASK_MAX, hrefOf, modesOf, type AskInput, type AskMode } from "@/lib/corriente";
import { askedLine } from "@/lib/edificio";
import { onItsWayLine, restoreText } from "@/lib/pedir-envio";
import { words } from "@/lib/i18n";
import { PEDIR } from "@/lib/pedir-words";
import { FICHA_DUDA_WORDS } from "@/lib/ficha-duda-words";
import { UNSURE, firstPick, pedirPicker, pedirPickerWords, resumesOnSend } from "@/lib/pedir-picker";
import { pedirAquiFileName, pedirAquiText, pedirAquiWords, type PedirAqui } from "@/lib/pedir-aqui";
import { Images } from "./images";
import { Btn, Label, Logo } from "./parts";
import { CnState } from "./cn-states";

// PLA-I2-10: the ask modes in the screen's language (fixed for the page load).
const MODES = modesOf();

// PLA-I2-10: the words live in lib/pedir-words.ts.
const pendingQ = (c: ConsultaView) => c.state === "cola" || c.state === "leyendo";

/** PLA-69, PLA-I88-6: a question whose run is still queued says it waits (with the runner's reason when known); only a
 *  started run says the PO reads the code. */
export const consultaLine = (c: Pick<ConsultaView, "state" | "held" | "answer">): string => {
  const w = words(PEDIR);
  return c.state === "cola" ? (c.held ? w.queued(c.held) : w.arrived) : c.state === "leyendo" ? w.reading : c.state === "sin_respuesta" ? w.noAnswer : w.read(c.answer?.branch ?? null);
};

const Thread = ({ c, po, onPedirlo, onMore, busy, fichaTo }: { c: ConsultaView; po: string; onPedirlo: (fix: string, m: AskMode) => void; onMore: (q: string) => void; busy: boolean; fichaTo?: string | null }) => {
  const [trail, setTrail] = useState(false);
  const [more, setMore] = useState("");
  const w = words(PEDIR);
  const a = c.answer;
  const reading = pendingQ(c);
  return (
    <section className="cor-thread" data-consulta={c.id} data-state={c.state} aria-live="polite">
      <p className="cor-thread-me">{c.text}</p>
      <p className="cor-cap">
        {po} ·{" "}
        {consultaLine(c)}
      </p>
      {/* PLA-I106-5: the question opens as a ficha too (the whole answer, what it rests on, and these same actions). */}
      {fichaTo && (
        <Link className="cor-thread-open" to={fichaTo} aria-label={words(FICHA_DUDA_WORDS).openAria} data-control="consulta-abrir">
          {words(FICHA_DUDA_WORDS).open}
        </Link>
      )}
      {reading && c.trail.length > 0 && (
        <ol className="cor-thread-trail">
          {c.trail.slice(-6).map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      )}
      {c.state === "sin_respuesta" && (
        <Btn kind="secondary" disabled={busy} onClick={() => onMore(c.text)} data-control="consulta-otra-vez">
          {w.askAgain}
        </Btn>
      )}
      {a && (
        <>
          {/* The Panel redesign: the answer reads as one card, and what it read follows it. */}
          <div className="cor-thread-answer">
            <p className="cor-thread-short">{a.short}</p>
            {a.why.length > 0 && (
              <p className="cor-text">
                <span className="cor-label">{w.why}</span> {a.why.join(" ")}
              </p>
            )}
            {/* PLA-I82-9: file paths stay behind the trail's click, out of the owner's answer. */}
            {trail && a.sources.length > 0 && (
              <p className="cor-cap">
                {w.whereSeen} {a.sources.map((s) => `${s.path}${s.line ? `:${s.line}` : ""}${s.missing ? w.missing : ""}`).join(" · ")}
              </p>
            )}
            <p className="cor-cap">{a.sure === "seen" ? w.seen : w.guessed} · {w.notLive}</p>
          </div>
          {c.trail.length > 0 && (
            <Btn kind="link" onClick={() => setTrail((x) => !x)} aria-expanded={trail} data-control="consulta-rastro">
              {trail ? w.hideTrail : w.showTrail(c.trail.length)}
            </Btn>
          )}
          {trail && !reading && c.trail.length > 0 && (
            <ol className="cor-thread-trail">
              {c.trail.slice(-6).map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ol>
          )}
          {a.fix && (
            <div className="cor-acts">
              <Btn kind="secondary" onClick={() => onPedirlo(a.fix!, "ya")} data-control="pedirlo-ya">
                {w.pedirloYa}
              </Btn>
              <Btn kind="quiet" onClick={() => onPedirlo(a.fix!, "forma")} data-control="pedirlo-forma">
                {w.pedirloForma}
              </Btn>
            </div>
          )}
          <form
            className="cor-ajuste-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (more.trim().length < 3 || busy) return;
              onMore(w.about(c.text.slice(0, 200), more.trim()));
              setMore("");
            }}
          >
            <input className="cor-input" value={more} maxLength={400} placeholder={w.askMorePlaceholder} aria-label={w.askMore} onChange={(e) => setMore(e.target.value)} />
            <Btn kind="secondary" type="submit" disabled={busy || more.trim().length < 3}>
              {w.ask}
            </Btn>
          </form>
        </>
      )}
    </section>
  );
};

/** PLA-I114-3: the screen's photo as a file for the request's pictures; none when it cannot be read. */
async function screenShot(a: PedirAqui): Promise<File | null> {
  if (!a.photo || typeof fetch === "undefined") return null;
  try {
    const r = await fetch(a.photo);
    if (!r.ok) return null;
    const b = await r.blob();
    const type = b.type || "image/png";
    return new File([b], pedirAquiFileName(a, type), { type });
  } catch {
    return null;
  }
}

/** PLA-I114-3: the card at the top of Pedir naming the screen the change is on. */
const AquiCard = ({ a, onQuitar }: { a: PedirAqui; onQuitar?: () => void }) => {
  const w = pedirAquiWords();
  return (
    <section className="cor-aqui" aria-label={`${w.eye} ${a.name}`} data-pedir-aqui={a.route}>
      <div className="cor-aqui-top">
        <span className="cor-aqui-eye">{w.eye}</span>
        {onQuitar && (
          <button type="button" className="cor-aqui-quitar" onClick={onQuitar} aria-label={w.quitarAria(a.name)} data-control="pedir-aqui-quitar">
            {w.quitar}
          </button>
        )}
      </div>
      <div className="cor-aqui-body">
        <span className={`cor-aqui-photo${a.photo ? "" : " none"}`}>{a.photo && <img alt="" src={a.photo} />}</span>
        <span className="cor-aqui-text">
          <b>{a.name}</b>
          <span>{w.partLine(a.part, a.where)}</span>
          <code>{a.route}</code>
        </span>
      </div>
      <p className="cor-cap">{a.photo ? w.photoGoes : w.noPhoto}</p>
    </section>
  );
};

export const Pedir = ({
  projects,
  initial,
  initialText,
  initialQuestion,
  disabled,
  onAsk,
  onPictures,
  onUnsure,
  pedidosTo,
  dudaTo,
  onResume,
  panel,
  onDraft,
  aqui = null,
  onQuitar,
  onSent,
}: {
  projects: OrgProject[];
  initial: string | null;
  /** Words handed over from elsewhere (Máquinas' «Algo falló»). */
  initialText?: string | null;
  /** PLA-67: the question to open (from the bar's «Ver la respuesta»). */
  initialQuestion?: string | null;
  disabled?: boolean;
  onAsk: (slug: string, input: AskInput) => Promise<AskResult>;
  onPictures: () => void;
  /** PLA-379: sends a request with no project to Asistente; without it the picker does not offer «No sé de qué proyecto». */
  onUnsure?: (text: string) => Promise<unknown>;
  pedidosTo: (slug: string) => string;
  /** PLA-I106-5: where a question opens as a ficha. */
  dudaTo?: (slug: string, id: string) => string;
  /** PLA-I92-9: resume a paused project (the screen's own resume call) before its request goes. */
  onResume: (slug: string) => Promise<void>;
  /** PLA-I112-1: the floating panel's layout (one project, no picker, tabs). */
  panel?: boolean;
  /** PLA-I112-1: whether words or pictures wait in the box (the floating button marks a draft). */
  onDraft?: (has: boolean) => void;
  /** PLA-I114-3: the screen of the Mapa the request is about («Pedir un cambio aquí»): its card, its line, its photo. */
  aqui?: PedirAqui | null;
  onQuitar?: () => void;
  /** PLA-I114-3: a request went (the screen's card is done with). */
  onSent?: () => void;
}) => {
  const w = words(PEDIR);
  const pw = pedirPickerWords();
  // PLA-I92-9: paused projects stay in the picker, marked; one chosen makes Pedir «Reanudar y pedir».
  const entries = pedirPicker(projects);
  const [slug, setSlug] = useState(() => (onUnsure && initial === UNSURE ? UNSURE : firstPick(entries, initial)));
  const unsure = slug === UNSURE;
  const pick = entries.find((x) => x.project.slug === slug) ?? null;
  const p = pick?.project ?? null;
  const held = !!pick?.paused;
  const [text, setText] = useState(initialText ?? "");
  const [mode, setMode] = useState<AskMode>("forma");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ text: string; key: string | null; pending?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fromAnswer, setFromAnswer] = useState<string | null>(null);
  const [openQ, setOpenQ] = useState<string | null>(initialQuestion ?? null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<"nuevo" | "pasado">("nuevo");
  // PLA-379: «No sé de qué proyecto» is the picker's last choice; opened on it, a phone scrolls the row to show it.
  const unsureOpt = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (unsure) unsureOpt.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [unsure]);
  const hasDraft = !!text.trim() || files.length > 0;
  useEffect(() => onDraft?.(hasDraft), [hasDraft, onDraft]);
  const consultas = useQuery({
    queryKey: ["consultas", slug],
    queryFn: () => api.consultas(slug),
    enabled: !!slug && !unsure,
    refetchInterval: (q) => (q.state.data?.consultas.some(pendingQ) ? 3000 : false),
  });
  const list = consultas.data?.consultas ?? [];
  const current = openQ ? (list.find((c) => c.id === openQ) ?? null) : null;
  // A new project closes the open question; the first render keeps the one the link asked for (PLA-67).
  const shownSlug = useRef(slug);
  useEffect(() => {
    if (shownSlug.current === slug) return;
    shownSlug.current = slug;
    setOpenQ(null);
    setFromAnswer(null);
  }, [slug]);

  const submit = async (input: AskInput) => {
    if (!p || !input.text.trim() || sending) return;
    setSending(true);
    setError(null);
    // PLA-I92-9: a paused project is resumed first; if that fails, nothing is sent and the words stay. PLA-I92-9
    // (review): not for a question, which is read-only (resumesOnSend).
    if (resumesOnSend(held, input.mode)) {
      try {
        await onResume(p.slug);
      } catch {
        setError(pw.resumeFailed(p.title));
        setSending(false);
        return;
      }
    }
    // PLA-I82-15 (guided test 4): the box clears and the status line confirms at once; the answer replaces it when
    // the server has it. A failed send puts the words (and pictures) back.
    const withAnswer = fromAnswer && input.mode !== "pregunta" ? { ...input, consulta: fromAnswer } : input;
    const sentFiles = files;
    // PLA-I114-3: the screen the request is about: a line naming it, and its photo as a picture (not for a question).
    const about = aqui;
    const sentMode = mode;
    setSent({ text: onItsWayLine(input.text, input.mode === "pregunta"), key: null, pending: true });
    setText("");
    setFiles([]);
    setMode("forma");
    setFromAnswer(null);
    try {
      const r = await onAsk(p.slug, about ? { ...withAnswer, text: pedirAquiText(about, withAnswer.text) } : withAnswer);
      if (input.mode === "pregunta" && r.consulta) {
        setSent(null);
        setOpenQ(r.consulta);
        void consultas.refetch();
        return;
      }
      let lost: string | null = null;
      const shot = about && r.key ? await screenShot(about) : null;
      const pictures = shot ? [shot, ...sentFiles] : sentFiles;
      if (pictures.length && r.key) {
        const up = await uploadPedidoImages(p.slug, r.key, pictures);
        if (up.error) lost = typeof up.error.detail.message === "string" ? up.error.detail.message : w.tryFromRequest;
        onPictures();
      }
      setSent({ text: askedLine(r, p.title) + (withAnswer.consulta ? w.answerAttached : "") + (lost ? w.picturesLost(pictures.length, lost) : ""), key: input.mode === "forma" ? r.key : null });
      if (about) onSent?.();
    } catch {
      setSent(null);
      setText((now) => restoreText(input.text, now));
      setFiles((now) => (now.length ? now : sentFiles));
      setMode(sentMode);
      if (withAnswer.consulta) setFromAnswer(withAnswer.consulta);
      setError(w.restored);
    } finally {
      setSending(false);
    }
  };
  // PLA-379: no project: the words go to Asistente (the company thread), with no mode and no pictures.
  const submitUnsure = async () => {
    const body = text.trim().slice(0, ASK_MAX);
    if (!body || sending || !onUnsure) return;
    setSending(true);
    setError(null);
    setSent({ text: w.unsureOnItsWay, key: null, pending: true });
    setText("");
    try {
      await onUnsure(body);
      setSent({ text: w.unsureSent, key: null });
    } catch {
      setSent(null);
      setText((now) => restoreText(body, now));
      setError(w.restored);
    } finally {
      setSending(false);
    }
  };
  const send = () => void (unsure ? submitUnsure() : submit({ text: text.trim().slice(0, ASK_MAX), mode }));
  const can = (!!p || unsure) && !!text.trim() && !sending && !disabled;
  const formEl = (
      <form
        className="cor-pedir-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {!panel && (
        <div>
          <Label>{w.pedir}</Label>
          <h1 className="cor-pedir-h">{w.heading}</h1>
        </div>
        )}
        {!panel && (
        <div>
          <Label as="p" id="pedir-para">
            {w.para}
          </Label>
          <div className="cor-seg" role="radiogroup" aria-labelledby="pedir-para" data-projects>
            {entries.map(({ project: x, paused: off }) => (
              <button key={x.slug} type="button" role="radio" aria-checked={x.slug === slug} className="cor-opt" onClick={() => setSlug(x.slug)} data-project={x.slug} data-paused={off ? "" : undefined}>
                <Logo slug={x.slug} title={x.title} size="sm" />
                {x.title}
                {off && <span className="cor-cap">{pw.pausedMark}</span>}
              </button>
            ))}
            {onUnsure && (
              <button ref={unsureOpt} type="button" role="radio" aria-checked={unsure} className="cor-opt" onClick={() => setSlug(UNSURE)} data-project={UNSURE}>
                {w.unsure}
              </button>
            )}
          </div>
          {held && p && (
            <p className="cor-cap" data-pedir-paused={p.slug}>
              {pw.pausedNote(p.title)}
            </p>
          )}
        </div>
        )}
        {panel && held && p && (
          <p className="cor-cap" data-pedir-paused={p.slug}>
            {pw.pausedNote(p.title)}
          </p>
        )}
        {panel && aqui && <AquiCard a={aqui} onQuitar={onQuitar} />}
        <div className="cor-pedir-box">
          <label className="cor-label" htmlFor="pedir-texto">
            {w.yourRequest}
          </label>
          <textarea
            id="pedir-texto"
            ref={area}
            className="cor-pedir-area"
            value={text}
            maxLength={ASK_MAX}
            placeholder={panel && aqui ? pedirAquiWords().placeholder(aqui.name) : p ? w.placeholderFor(p.title) : unsure ? w.unsurePlaceholder : w.placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (can) send();
              }
            }}
            disabled={disabled}
            data-pedir-area
          />
          {mode !== "pregunta" && !unsure ? (
            <Images files={files} onChange={setFiles} textarea={area} count={`${text.length} / ${ASK_MAX}`} disabled={disabled || sending} />
          ) : (
            <div className="cor-images">
              <span className="cor-images-hint">{unsure ? w.unsureNoPictures : w.noPictures}</span>
              <span className="cor-cap">{`${text.length} / ${ASK_MAX}`}</span>
            </div>
          )}
        </div>
        {fromAnswer && mode !== "pregunta" && <p className="cor-cap">{w.carriesAnswer}</p>}
        {!unsure && (
        <div className="cor-pedir-how">
          <Label as="p" id="pedir-como">
            {w.how}
          </Label>
          <div className="cor-modes" role="radiogroup" aria-labelledby="pedir-como">
            {MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className="cor-mode" onClick={() => (setMode(m.id), m.id === "pregunta" && setFromAnswer(null))} data-mode={m.id}>
                <span className="cor-mode-name">
                  <i aria-hidden />
                  {m.name}
                </span>
                <span className="cor-text">{m.line}</span>
                <span className="cor-cap">→ {w.where[m.id].toUpperCase()}</span>
              </button>
            ))}
          </div>
          {panel && (
            <p className="cor-text cor-pedir-modeline" data-pedir-modeline={mode}>
              {MODES.find((m) => m.id === mode)!.line} <span className="cor-key">→ {w.where[mode].toUpperCase()}</span>
            </p>
          )}
        </div>
        )}
        {panel && (
          <section className="cor-pedir-next" aria-label={w.whatNext}>
            <Label as="h2">{w.whatNext}</Label>
            <ol className="cor-next">
              {w.next[mode].map(([b, t], i) => (
                <li key={i}>
                  <span className="cor-key">{i + 1}</span>
                  <span>
                    <b>{b}</b> {t}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
        <div className="cor-acts">
          <Btn kind="primary" type="submit" disabled={!can} data-pedir-send>
            {sending ? w.sending : resumesOnSend(held, mode) ? pw.resumeAndAsk : mode === "pregunta" && !unsure ? w.ask : w.pedir}
          </Btn>
          <span className="cor-cap">⌘ ↵</span>
          <span className="cor-text" role="status" aria-live="polite" data-pedir-said={error ? "error" : sent ? (sent.pending ? "pending" : "ok") : undefined}>
            {error ? (
              <span className="cor-state bad">{error}</span>
            ) : sent ? (
              <>
                {sent.pending ? "" : "✓ "}
                {sent.text}{" "}
                {sent.key && p && (
                  <Link to={pedidosTo(p.slug)} className="cor-inline">
                    {w.seeInPedidos}
                  </Link>
                )}
              </>
            ) : p ? (
              w.receivedBy(p.title)
            ) : unsure ? (
              w.unsureTo
            ) : (
              w.noProjects
            )}
          </span>
        </div>
      </form>
  );
  // PLA-I112-1: the floating panel. A question's thread takes the panel's place; «Lo pedido» lists the past questions.
  const openThread = (c: ConsultaView) => (
    <Thread
      c={c}
      po={w.poOf(p?.title ?? "")}
      busy={sending}
      fichaTo={dudaTo && p ? dudaTo(p.slug, c.id) : null}
      onMore={(q) => void submit({ text: q.slice(0, ASK_MAX), mode: "pregunta" })}
      onPedirlo={(fix, m) => {
        setText(fix.slice(0, ASK_MAX));
        setMode(m);
        setFromAnswer(c.id);
        setOpenQ(null);
        setTab("nuevo");
        setTimeout(() => area.current?.focus(), 0);
      }}
    />
  );
  if (panel)
    return (
      <div className="cor-pedirpage panel" data-pedir-page={slug} data-pedir-panel>
        {/* Panel redesign (PedirHilo): the tabs stay above an open answer, «Lo pedido» lit; either tab leaves it. */}
        <div className="cor-pedir-tabs" role="tablist" aria-label={w.pedir}>
          <button type="button" role="tab" id="pedir-tab-nuevo" aria-selected={!(current && p) && tab === "nuevo"} aria-controls="pedir-tabpanel" className="cor-pedir-tab" onClick={() => (setOpenQ(null), setTab("nuevo"))} data-pedir-tab="nuevo">
            {w.tabNew}
          </button>
          <button type="button" role="tab" id="pedir-tab-pasado" aria-selected={!!(current && p) || tab === "pasado"} aria-controls="pedir-tabpanel" className="cor-pedir-tab" onClick={() => (setOpenQ(null), setTab("pasado"))} data-pedir-tab="pasado">
            {w.tabPast}
            {list.length > 0 && <span className="cor-cap">{list.length}</span>}
          </button>
        </div>
        {current && p ? (
          <div id="pedir-tabpanel" role="tabpanel" aria-labelledby="pedir-tab-pasado" className="cor-pedir-paneltread" data-pedir-thread={current.id}>
            <Btn kind="link" onClick={() => (setOpenQ(null), setTab("pasado"))} data-control="pedir-volver">
              ← {w.backToPast}
            </Btn>
            {openThread(current)}
          </div>
        ) : (
          <>
            <div id="pedir-tabpanel" role="tabpanel" aria-labelledby={`pedir-tab-${tab}`} className="cor-pedir-tabpanel">
              {tab === "nuevo" ? (
                formEl
              ) : (
                <section aria-label={w.past} data-anteriores={list.length}>
                  {list.length ? (
                    <ul className="cor-brief">
                      {list.slice(0, 20).map((c) => (
                        <li key={c.id}>
                          <button type="button" className="cor-row cor-pedir-pastrow" onClick={() => setOpenQ(c.id)} data-consulta-open={c.id}>
                            <span className="cor-ellipsis">{c.text}</span>
                            <span className={`cor-state ${pendingQ(c) ? "live" : ""}`} data-chip={c.state === "cola" ? "cola" : c.state === "leyendo" ? "leyendo" : c.answer ? "contestada" : "sin"}>{c.state === "cola" ? w.stateQueued : c.state === "leyendo" ? w.stateReading : c.answer ? w.stateAnswered : w.stateNoAnswer}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : consultas.isPending ? (
                    <p className="cor-text" data-anteriores-cargando>
                      {w.loadingPast}
                    </p>
                  ) : (
                    <p className="cor-text">{w.pastEmpty}</p>
                  )}
                  {p && (
                    <Link className="cor-btn link" to={pedidosTo(p.slug)} data-control="pedir-ver-todo">
                      {w.seeAllInTodo}
                    </Link>
                  )}
                </section>
              )}
            </div>
          </>
        )}
      </div>
    );
  // PedirSinProyectos: no project to ask is one centred state, with the way to Proyectos.
  if (!entries.length && !panel)
    return (
      <div className="cn-page-state" data-pedir-page="" data-pedir-none>
        <CnState
          icon="pause"
          tone="amber"
          title={w.noProjects}
          text={w.noProjectsWhy}
          actions={
            <Link className="cor-btn primary big" to={hrefOf({ view: "corriente" })}>
              {w.goToProjects}
            </Link>
          }
        />
      </div>
    );
  return (
    <div className="cor-pedirpage" data-pedir-page={slug}>
      {formEl}
      <aside className="cor-pedir-side">
        {current && p ? (
          <>
            <div className="cor-side-head">
              <Label as="h2">{w.yourQuestion(p.title)}</Label>
              <Btn kind="link" onClick={() => setOpenQ(null)}>
                {w.back}
              </Btn>
            </div>
            <Thread
              c={current}
              po={w.poOf(p.title)}
              busy={sending}
              fichaTo={dudaTo ? dudaTo(p.slug, current.id) : null}
              onMore={(q) => void submit({ text: q.slice(0, ASK_MAX), mode: "pregunta" })}
              onPedirlo={(fix, m) => {
                setText(fix.slice(0, ASK_MAX));
                setMode(m);
                setFromAnswer(current.id);
                setOpenQ(null);
                area.current?.focus();
              }}
            />
          </>
        ) : (
          <>
            <section aria-label={w.whatNext}>
              <Label as="h2">{unsure ? w.whatNext : w.whatNextOf(MODES.find((m) => m.id === mode)!.name)}</Label>
              <ol className="cor-next">
                {(unsure ? w.unsureNext : w.next[mode]).map(([b, t], i) => (
                  <li key={i}>
                    <span className="cor-key">{i + 1}</span>
                    <span>
                      <b>{b}</b> {t}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            {!unsure && (
            <section aria-label={w.past} data-anteriores={list.length}>
              <Label as="h2">{w.pastOf(p?.title ?? "")}</Label>
              {list.length ? (
                <ul className="cor-brief">
                  {list.slice(0, 4).map((c) => (
                    <li key={c.id}>
                      <button type="button" className="cor-row cn-qrow" onClick={() => setOpenQ(c.id)} data-consulta-open={c.id}>
                        <span className="cor-ellipsis">
                          {c.text}
                        </span>
                        <span className={`cor-state ${pendingQ(c) ? "live" : ""}`} data-chip={c.state === "cola" ? "cola" : c.state === "leyendo" ? "leyendo" : c.answer ? "contestada" : "sin"}>{c.state === "cola" ? w.stateQueued : c.state === "leyendo" ? w.stateReading : c.answer ? w.stateAnswered : w.stateNoAnswer}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : consultas.isPending ? (
                <p className="cor-text cn-side-note" data-anteriores-cargando>
                  {w.loadingPast}
                </p>
              ) : (
                <p className="cor-text cn-side-note">
                  {w.noPast}
                </p>
              )}
            </section>
            )}
          </>
        )}
      </aside>
    </div>
  );
};
