// PLA-I86-11 (fork PLA-I3-17; mockup pass 1, items 3 and 5): Te toca draws the life of a change as one current with three
// stations, «Antes de empezar» → «Listo para ver» → «Siempre me pregunta» → the app. Each station is a pile: its top card
// is open and decided in place, the rest are one-line peeks that open with a click. Each card's words, controls and
// rules come from @/lib/pantalla; every act goes through a route that already exists (a sketch round's keep,
// POST /api/company/decisions/:id, Compañía's Publicar sheet, Despliegue). No card has a coloured stripe
// on its edge; the project is its mark and its name, as on Inicio.
// Night look (canvas boards PantallaTeToca, PantallaAntes, PantallaListo, PantallaSiempre, PantallaVacio, MovilPantalla):
// a pile's open card is a glass card with its pile as a kicker; the rest are closed cards (mark, name, title, one chip).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronRightIcon, DatabaseIcon, PlayIcon, PlusIcon, MinusIcon, UndoIcon, UploadIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api, screenApi, type ScreenQuestionCard, type ScreenRead } from "@/lib/api";
import { linkTo } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import {
  antesCard,
  deleteConfirmed,
  deshacerCard,
  listoCard,
  peekOf,
  placeOf,
  planCard,
  preguntaCard,
  publicarCard,
  siempreCard,
  ownerLine,
  type CardFacts,
  type Place,
} from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { deliveryProof } from "@/lib/pantalla-prueba";
import { useProbadorRead } from "@/components/corriente/reads";
import { Btn, BtnLink } from "@/components/corriente/parts";
import { FotoMini } from "@/components/corriente/fotos-cambio";
import { ProjectMark } from "@/components/plania-mark";

type Narrow<K extends CardFacts["kind"]> = Extract<CardFacts, { kind: K }>;

const useAct = () => {
  const client = useQueryClient();
  return <V = void,>(fn: (v: V) => Promise<unknown>) => ({
    mutationFn: fn,
    onSettled: () => void client.invalidateQueries({ queryKey: ["company"] }),
  });
};

/** The open card's head: its pile as an amber kicker (it waits on him), the project, the title. */
const Head = ({ c, title }: { c: CardFacts; title: string }) => (
  <div className="pan-card-head">
    <p className="pan-kicker">
      <span className="pan-diamond" aria-hidden />
      <span className="pan-kicker-place">{words(PANTALLA_WORDS).kinds[placeOf(c)]}</span>
      <span className="pan-project">{ownerLine(c.project_title)}</span>
    </p>
    <h3 className="pan-card-title">{title}</h3>
  </div>
);

const Failed = ({ show, text }: { show: boolean; text?: string }) => (show ? <p className="pan-bad" role="alert">{text ?? words(PANTALLA_WORDS).failed}</p> : null);
const Done = () => (
  <span className="pan-done" role="status">
    <CheckIcon aria-hidden />
    {words(PANTALLA_WORDS).done}
  </span>
);

/** A closed part of a card (Qué va a pasar, Borradores) that opens with a click. */
const Fold = ({ label, id, children }: { label: string; id: string; children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className={`pan-fold ${open ? "open" : ""}`}>
      <button type="button" className="pan-fold-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-control={`fold-${id.replace(/-[^-]*$/, "")}`}>
        <span className="pan-fold-label">{label}</span>
        {open ? <MinusIcon aria-hidden /> : <PlusIcon aria-hidden />}
      </button>
      {open && (
        <div className="pan-fold-body" id={id}>
          {children}
        </div>
      )}
    </div>
  );
};

// ---- «Antes de empezar»

const AntesCard = ({ c }: { c: Narrow<"antes"> }) => {
  const w = words(PANTALLA_WORDS);
  const v = antesCard(c);
  const act = useAct();
  const keepOne = useMutation(act((sketch: string) => screenApi.keepSketch(c.project, c.round.id, sketch)));
  const sketches = v.borradores?.sketches ?? [];
  return (
    <article className="cor-card pan-card" data-card="antes">
      <Head c={c} title={v.title} />
      {(v.whatHappens || sketches.length > 0) && (
        <div className="pan-folds">
          {v.whatHappens && (
            <Fold label={v.whatHappens.title} id={`qvp-${c.id}`}>
              {v.whatHappens.sections.map((s) => (
                <p key={s.title} className="pan-fold-line">
                  <b>{s.title}:</b> {s.text}
                </p>
              ))}
            </Fold>
          )}
          {sketches.length > 0 && (
            <Fold label={w.sketchesCount(sketches.length)} id={`bor-${c.id}`}>
              <div className="pan-sketches">
                {sketches.map((s) => (
                  <div key={s.id} className="pan-sketch">
                    <span className="pan-sketch-art" aria-hidden>
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                    <b>{s.title}</b>
                    {s.summary ? <span className="pan-muted small">{s.summary}</span> : null}
                    {s.keep && (
                      <Btn kind="secondary" small disabled={keepOne.isPending || keepOne.isSuccess} onClick={() => keepOne.mutate(s.id)} data-control="quedarme">
                        {s.keep}
                      </Btn>
                    )}
                  </div>
                ))}
              </div>
              {keepOne.isSuccess && <Done />}
              <Failed show={keepOne.isError} />
            </Fold>
          )}
        </div>
      )}
    </article>
  );
};

// ---- «Listo para ver»

const ChangesForm = ({ id, onDone }: { id: string; onDone: () => void }) => {
  const w = words(PANTALLA_WORDS);
  const act = useAct();
  const [text, setText] = useState("");
  const send = useMutation({ ...act(() => api.actDecision(id, { action: "cambios", text: text.trim() })), onSuccess: onDone });
  return (
    <form
      className="pan-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send.mutate();
      }}
    >
      <label className="pan-field-label" htmlFor={`cambios-${id}`}>
        {words(PANTALLA_WORDS).askChanges}
      </label>
      <textarea id={`cambios-${id}`} autoFocus className="cor-textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={w.changesPlaceholder} maxLength={2000} rows={3} data-control="cambios-texto" />
      <div className="pan-acts">
        <Btn kind="secondary" type="submit" disabled={!text.trim() || send.isPending} data-control="cambios-enviar">
          {w.changesSend}
        </Btn>
        <Btn kind="quiet" type="button" onClick={onDone} data-control="cambios-cancelar">
          {w.stopNo}
        </Btn>
      </div>
      <Failed show={send.isError} />
    </form>
  );
};

const Acts = ({ id, acts, extra }: { id: string; acts: { action: "aceptar" | "fusionar" | "cambios"; label: string }[]; extra?: ReactNode }) => {
  const act = useAct();
  const [changes, setChanges] = useState(false);
  const accept = acts.find((a) => a.action !== "cambios");
  const askChanges = acts.find((a) => a.action === "cambios");
  const run = useMutation(act(() => api.actDecision(id, { action: accept!.action })));
  if (run.isSuccess)
    return (
      <div className="pan-acts">
        <Done />
        {extra && <span className="pan-grow" aria-hidden />}
        {extra}
      </div>
    );
  return (
    <>
      {changes ? (
        <ChangesForm id={id} onDone={() => setChanges(false)} />
      ) : (
        <div className="pan-acts">
          {accept && (
            <Btn kind="primary" onClick={() => run.mutate()} disabled={run.isPending} data-control="aceptar">
              {accept.label}
            </Btn>
          )}
          {askChanges && (
            <Btn kind="secondary" onClick={() => setChanges(true)} data-control="pedir-cambios">
              {askChanges.label}
            </Btn>
          )}
          {extra && <span className="pan-grow" aria-hidden />}
          {extra}
        </div>
      )}
      <Failed show={run.isError} />
    </>
  );
};

/** PLA-271 (guided test): the delivery's photo of the change (PLA-I109-3), its test copy and its test counts, from the same
 *  reads Compañía's card uses. The card showed only Aceptar and Pedir cambios. */
const Prueba = ({ c, tests, extra }: { c: Narrow<"listo"> | Narrow<"siempre">; tests: string | null; extra?: ReactNode }) => {
  const probador = useProbadorRead(c.project, c.key);
  const v = deliveryProof(probador.data);
  if (!v.foto && !v.live && !tests && !extra) return null;
  const failing = (c.tests?.fail ?? 0) > 0;
  return (
    <div className="pan-prueba" data-prueba>
      {v.foto && (
        <figure className="pan-pair" data-foto-cambio>
          <span className="pan-shot">
            <FotoMini f={v.foto} />
          </span>
          {v.label && <figcaption className="pan-shot-cap">{v.label}</figcaption>}
        </figure>
      )}
      <div className="pan-prueba-links">
        {tests && (
          <span className={`pan-chip ${failing ? "amber" : "green"}`} data-tests>
            <span className="pan-chip-dot" aria-hidden />
            {tests}
          </span>
        )}
        {v.see && (
          <BtnLink kind="link" className="pan-link" to={linkTo({ slug: c.project, ver: { kind: "entrega", id: c.id } })} data-control="fotos-cambio">
            {v.see}
          </BtnLink>
        )}
        {v.live && (
          <a className="cor-btn link pan-link" href={v.live.url} target="_blank" rel="noreferrer" data-control="en-vivo">
            {v.live.label}
          </a>
        )}
        {extra}
      </div>
    </div>
  );
};

const ListoCard = ({ c }: { c: Narrow<"listo"> }) => {
  const w = words(PANTALLA_WORDS);
  const v = listoCard(c);
  return (
    <article className="cor-card pan-card" data-card="listo">
      <Head c={c} title={v.title} />
      <p className="pan-lead">{v.lead}</p>
      <Prueba
        c={c}
        tests={v.tests}
        extra={
          c.preview_url && v.previewLabel ? (
            <a className="cor-btn link pan-link" href={c.preview_url} target="_blank" rel="noreferrer" data-control="verlo">
              <PlayIcon aria-hidden className="size-3.5" />
              {v.previewLabel}
            </a>
          ) : null
        }
      />
      <Acts
        id={c.id}
        acts={v.acts}
        extra={
          <BtnLink kind="link" className="pan-link" to={linkTo({ slug: c.project, ver: { kind: "entrega", id: c.id } })} data-control="en-compania">
            {w.toCompania}
          </BtnLink>
        }
      />
    </article>
  );
};

// ---- «Siempre me pregunta»

const BorrarForm = ({ id, name, code, ask, act: label }: { id: string; name: string; code: string; ask: string; act: string }) => {
  const w = words(PANTALLA_WORDS);
  const act = useAct();
  const [typed, setTyped] = useState({ name: "", code: "" });
  const ok = deleteConfirmed(typed, name, id);
  const run = useMutation(act(() => screenApi.confirmDelete(id, typed)));
  if (run.isSuccess) return <Done />;
  return (
    <form
      className="pan-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) run.mutate();
      }}
      data-borrar
    >
      <p className="pan-lead">{ask}</p>
      <div className="pan-borrar-fields">
        <label>
          <span>{w.borrarName}</span>
          <input className="cor-input" value={typed.name} aria-invalid={run.isError || undefined} onChange={(e) => setTyped({ ...typed, name: e.target.value })} autoComplete="off" data-control="borrar-nombre" />
        </label>
        <label>
          <span>{w.borrarCode}</span>
          <input className="cor-input pan-code-input" value={typed.code} aria-invalid={run.isError || undefined} onChange={(e) => setTyped({ ...typed, code: e.target.value })} autoComplete="off" autoCapitalize="characters" maxLength={8} data-control="borrar-codigo" />
          {run.isError && (
            <span className="pan-bad" role="alert">
              {w.borrarWrong}
            </span>
          )}
        </label>
      </div>
      <div className="pan-acts">
        <Btn kind="amber" className="pan-borrar" type="submit" disabled={!ok || run.isPending} data-control="borrar">
          {label}
        </Btn>
        <span className="pan-warn-text small">{w.borrarNoUndo}</span>
      </div>
    </form>
  );
};

const Why = ({ text }: { text: string }) => <p className="pan-why">{text}</p>;

const SiempreCard = ({ c }: { c: Narrow<"siempre"> }) => {
  const v = siempreCard(c);
  return (
    <article className="cor-card pan-card ask" data-card="siempre">
      <Head c={c} title={v.title} />
      <div className="pan-whys">
        {v.why.map((x) => (
          <Why key={x} text={x} />
        ))}
      </div>
      <Prueba c={c} tests={v.tests} />
      {v.borrar && <BorrarForm id={c.id} {...v.borrar} />}
      {v.acts.length > 0 && <Acts id={c.id} acts={v.acts} />}
    </article>
  );
};

const PublicarCard = ({ c }: { c: Narrow<"publicar"> }) => {
  const w = words(PANTALLA_WORDS);
  const v = publicarCard(c);
  return (
    <article className="cor-card pan-card ask" data-card="publicar">
      <Head c={c} title={v.title} />
      <div className="pan-whys">
        <Why text={w.fixedWhy.releases} />
      </div>
      <p className="pan-text">{v.steps}</p>
      {v.dbWarning && (
        <p className="pan-notice amber" data-db-warning>
          <DatabaseIcon aria-hidden />
          <span>{v.dbWarning}</span>
        </p>
      )}
      <p className={v.canUndo ? "pan-muted-text" : "pan-warn-text"} data-undo={v.canUndo ? "si" : "no"}>
        {v.undo}
      </p>
      <div className="pan-acts">
        {/* Compañía's own Publicar sheet: the backup, the SQL review and the migration hold all live there. */}
        <BtnLink kind="primary" to={`/ceo?hoja=${encodeURIComponent(`publicar:${c.project}`)}`} data-control="publicar">
          <UploadIcon aria-hidden className="size-4" />
          {v.act}
        </BtnLink>
        <BtnLink kind="link" className="pan-link" to="/ceo" data-control="en-compania">
          {w.toCompania}
        </BtnLink>
      </div>
    </article>
  );
};

const DeshacerCard = ({ c, now }: { c: Narrow<"deshacer">; now: number }) => {
  const v = deshacerCard(c, now);
  if (!v) return null;
  const to = c.undo.env ? linkTo({ slug: c.project, tab: "camino", ver: { kind: "camino", sec: `env:${c.undo.env}` } }) : linkTo({ slug: c.project, tab: "camino" });
  return (
    <article className="cor-card pan-card" data-card="deshacer">
      <Head c={c} title={v.title} />
      <p className="pan-text">{v.lead}</p>
      <p className="pan-muted-text">{v.undo}</p>
      <div className="pan-acts">
        <BtnLink kind="secondary" to={to} data-control="deshacer">
          <UndoIcon aria-hidden className="size-4" />
          {v.act}
        </BtnLink>
      </div>
    </article>
  );
};

const PreguntaCard = ({ c }: { c: ScreenQuestionCard }) => {
  const v = preguntaCard(c);
  const act = useAct();
  const [text, setText] = useState("");
  const answer = useMutation(act((n: number | null) => (n ? api.actDecision(c.id, { action: "elegir", option: n }) : api.actDecision(c.id, { action: "responder", text: text.trim() }))));
  return (
    <article className="cor-card pan-card ask" data-card="pregunta">
      <Head c={c} title={v.title} />
      {answer.isSuccess ? (
        <Done />
      ) : (
        <>
          {v.options.length > 0 && (
            <div className="pan-options">
              {v.options.map((o) => (
                <Btn key={o.n} kind="secondary" disabled={answer.isPending} onClick={() => answer.mutate(o.n)} data-control="opcion">
                  {o.label}
                </Btn>
              ))}
            </div>
          )}
          <form
            className="pan-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) answer.mutate(null);
            }}
          >
            <textarea className="cor-textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={v.placeholder} aria-label={v.placeholder} maxLength={2000} rows={2} data-control="respuesta" />
            <div className="pan-acts">
              <Btn kind="secondary" type="submit" disabled={!text.trim() || answer.isPending} data-control="responder">
                {v.send}
              </Btn>
            </div>
          </form>
        </>
      )}
      <Failed show={answer.isError} />
    </article>
  );
};

// PLA-I87-22: a plan for a request. «Empezar» is the plan's own empezar (its steps are made and Taller starts); «Así no»
// cancels the request, as Compañía's Cancelar does.
const PlanCard = ({ c }: { c: Narrow<"plan"> }) => {
  const v = planCard(c);
  const act = useAct();
  const decide = useMutation(act((action: "empezar" | "cancelar") => api.actDecision(c.id, { action })));
  return (
    <article className="cor-card pan-card" data-card="plan">
      <Head c={c} title={v.title} />
      <p className="pan-lead">{v.lead}</p>
      {v.understood && (
        <div className="pan-box">
          <p className="pan-understood">{v.understood}</p>
        </div>
      )}
      <ol className="pan-steps" data-plan-steps>
        {v.steps.map((x, i) => (
          <li key={i} className="pan-plan-step">
            <p className="pan-step-title">{x.title}</p>
            <p className="pan-plan-note">{x.doneWhen}</p>
          </li>
        ))}
      </ol>
      {v.cost && <p className="pan-plan-note">{v.cost}</p>}
      {decide.isSuccess ? (
        <Done />
      ) : (
        <div className="pan-acts">
          <Btn kind="primary" disabled={decide.isPending} onClick={() => decide.mutate("empezar")} data-control="plan-empezar">
            {v.start}
          </Btn>
          <Btn kind="secondary" disabled={decide.isPending} onClick={() => decide.mutate("cancelar")} data-control="plan-asi-no">
            {v.no}
          </Btn>
        </div>
      )}
      <Failed show={decide.isError} />
    </article>
  );
};

const CardView = ({ c, now }: { c: CardFacts; now: number }) => {
  switch (c.kind) {
    case "antes":
      return <AntesCard c={c} />;
    case "listo":
      return <ListoCard c={c} />;
    case "siempre":
      return <SiempreCard c={c} />;
    case "publicar":
      return <PublicarCard c={c} />;
    case "deshacer":
      return <DeshacerCard c={c} now={now} />;
    case "pregunta":
      return <PreguntaCard c={c} />;
    case "plan":
      return <PlanCard c={c} />;
  }
};

// ---- the piles

/** A closed card's chip colour: sketches are work in progress (violet), a preview is blue, what always asks and a
 *  question wait on him (amber); the rest are plain. Never red: «Parar todo» is the only red on these pages. */
const peekTone = (c: CardFacts): "violet" | "blue" | "amber" | "plain" => {
  if (c.kind === "antes") return c.round.status === "open" && c.round.sketches.some((x) => x.status === "done") ? "violet" : "plain";
  if (c.kind === "listo") return c.preview_url ? "blue" : "plain";
  if (c.kind === "siempre" || c.kind === "publicar" || c.kind === "pregunta") return "amber";
  return "plain";
};

const Peek = ({ c, onOpen }: { c: CardFacts; onOpen: () => void }) => {
  const w = words(PANTALLA_WORDS);
  const p = peekOf(c);
  return (
    <button type="button" className="pan-peek" onClick={onOpen} aria-label={w.openCard(p.title)} data-peek={c.id} data-control="abrir">
      <span className="pan-peek-top">
        <ProjectMark slug={c.project} name={c.project_title} className="pan-peek-mark size-[22px] rounded-[6px]" />
        <span className="pan-peek-project">{p.project}</span>
        <ChevronRightIcon aria-hidden className="pan-peek-go" />
      </span>
      <span className="pan-peek-title">{p.title}</span>
      {p.tag && <span className={`pan-chip ${peekTone(c)}`}>{p.tag}</span>}
    </button>
  );
};

const Pile = ({ place, cards, now }: { place: Place; cards: CardFacts[]; now: number }) => {
  const w = words(PANTALLA_WORDS);
  const [openId, setOpenId] = useState<string | null>(null);
  // A deshacer card that can no longer be undone shows nothing, so it is not a card here either.
  const shown = cards.filter((c) => c.kind !== "deshacer" || deshacerCard(c, now));
  const top = shown.find((c) => c.id === openId) ?? shown[0];
  const rest = shown.filter((c) => c !== top);
  return (
    <section className={`pan-pile ${place}`} aria-labelledby={`pile-${place}`} data-place={place}>
      <div className="pan-pile-head">
        <h2 id={`pile-${place}`}>
          {w.kinds[place]}
          <span className={`pan-count ${place} ${shown.length ? "" : "zero"}`} aria-label={w.teTocaCount(shown.length)}>
            {shown.length}
          </span>
        </h2>
        <p className="pan-pile-hint">{w.kindHints[place]}</p>
      </div>
      <div className="pan-pile-body">
        {top ? <CardView key={top.id} c={top} now={now} /> : <p className="pan-pile-empty">{w.pileEmpty}</p>}
        {rest.map((c) => (
          <Peek key={c.id} c={c} onOpen={() => setOpenId(c.id)} />
        ))}
      </div>
    </section>
  );
};

// The empty state's line in two parts: its first sentence as the title, the rest under it.
const firstSentence = (s: string) => s.split(/(?<=\.)\s/)[0] ?? s;
const restSentences = (s: string) => s.split(/(?<=\.)\s/).slice(1).join(" ");

export const TeTocaPlace = ({ read }: { read: ScreenRead }) => {
  const w = words(PANTALLA_WORDS);
  const now = new Date(read.now).getTime();
  if (!read.cards.length)
    return (
      <div className="cor-card pan-empty" data-te-toca-empty>
        <span className="pan-empty-mark" aria-hidden>
          <CheckIcon />
        </span>
        <p className="pan-empty-title">{firstSentence(w.teTocaEmpty)}</p>
        {restSentences(w.teTocaEmpty) && <p className="pan-empty-text">{restSentences(w.teTocaEmpty)}</p>}
        {read.elsewhere > 0 && (
          <BtnLink kind="link" to="/ceo" data-control="en-compania">
            {w.toCompania}
          </BtnLink>
        )}
      </div>
    );
  return (
    <div className="pan-tetoca" data-te-toca>
      <div className="pan-piles">
        {(["antes", "listo", "siempre"] as const).map((place) => (
          <Pile key={place} place={place} cards={read.cards.filter((c) => placeOf(c) === place)} now={now} />
        ))}
      </div>
    </div>
  );
};
