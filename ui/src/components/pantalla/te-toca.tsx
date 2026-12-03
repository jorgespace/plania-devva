// PLA-I3-17: Te toca, one list of what waits for the owner in three kinds of card (docs/screen.md). Each card's words,
// controls and rules come from @/lib/pantalla; every act goes through a route that already exists (the world's
// behaviours, a sketch round's keep, POST /api/company/decisions/:id, Compañía's Publicar sheet, Despliegue).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api, screenApi, type ScreenQuestionCard, type ScreenRead } from "@/lib/api";
import { linkTo } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import {
  antesCard,
  deleteConfirmed,
  deshacerCard,
  listoCard,
  pensarloCard,
  preguntaCard,
  publicarCard,
  siempreCard,
  teTocaGroups,
  teTocaHead,
  ownerLine,
  type CardFacts,
} from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { Btn, BtnLink, Label } from "@/components/corriente/parts";
import { VideoPrueba } from "@/components/corriente/video-prueba";

type Card = CardFacts;
type Narrow<K extends CardFacts["kind"]> = Extract<CardFacts, { kind: K }>;

const useAct = () => {
  const client = useQueryClient();
  return <V = void,>(fn: (v: V) => Promise<unknown>) => ({
    mutationFn: fn,
    onSettled: () => void client.invalidateQueries({ queryKey: ["company"] }),
  });
};

const Head = ({ title, project }: { title: string; project: string }) => (
  <div className="pan-card-head">
    <span className="pan-card-project">{project}</span>
    <h3 className="pan-card-title">{title}</h3>
  </div>
);

const Failed = ({ show }: { show: boolean }) => (show ? <p className="pan-bad">{words(PANTALLA_WORDS).failed}</p> : null);

// ---- «Antes de empezar»

const Behaviour = ({ c, b, controls }: { c: Narrow<"antes">; b: ReturnType<typeof antesCard>["behaviours"][number]; controls: ReturnType<typeof antesCard>["controls"] }) => {
  const w = words(PANTALLA_WORDS);
  const act = useAct();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const approve = useMutation(act(() => screenApi.decideBehaviour(c.project, c.key, b.id, "approved")));
  // «Así no»: his own words replace it (added approved, as the world adds the owner's words), or it is just retired.
  const sendBack = useMutation(
    act(async () => {
      if (text.trim()) await screenApi.addBehaviour(c.project, c.key, text.trim());
      await screenApi.decideBehaviour(c.project, c.key, b.id, "retired");
    }),
  );
  const mine = controls.filter((x) => x.behaviour === b.id);
  const done = approve.isSuccess ? w.approved : sendBack.isSuccess ? (text.trim() ? w.sentBack : w.retired) : b.status;
  return (
    <li className="pan-behaviour" data-behaviour={b.id}>
      <q>{b.text}</q>
      {done ? (
        <span className="cor-state ok">{done}</span>
      ) : writing ? (
        <form
          className="pan-form"
          onSubmit={(e) => {
            e.preventDefault();
            sendBack.mutate();
          }}
        >
          <textarea className="cor-textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={w.sendBackPlaceholder} aria-label={w.sendBackPlaceholder} maxLength={500} />
          <div className="pan-acts">
            <Btn kind="secondary" small type="submit" disabled={sendBack.isPending}>
              {w.sendBackSave}
            </Btn>
            <Btn kind="quiet" small type="button" onClick={() => setWriting(false)}>
              {w.stopNo}
            </Btn>
          </div>
        </form>
      ) : (
        <div className="pan-acts">
          {mine.map((x) =>
            x.action === "approve" ? (
              <Btn key="a" kind="secondary" small onClick={() => approve.mutate()} disabled={approve.isPending} data-control="aprobar-uno">
                {x.label}
              </Btn>
            ) : (
              <Btn key="s" kind="quiet" small onClick={() => setWriting(true)} data-control="asi-no">
                {x.label}
              </Btn>
            ),
          )}
        </div>
      )}
      <Failed show={approve.isError || sendBack.isError} />
    </li>
  );
};

const AntesCard = ({ c }: { c: Narrow<"antes"> }) => {
  const v = antesCard(c);
  const act = useAct();
  const keepOne = useMutation(act((sketch: string) => (c.round ? screenApi.keepSketch(c.project, c.round.id, sketch) : Promise.resolve())));
  return (
    <article className="cor-card pan-card" data-card="antes">
      <Head title={v.title} project={v.project} />
      {v.behaviours.length > 0 && (
        <>
          <p className="cor-text">{v.lead}</p>
          <ul className="pan-behaviours">
            {v.behaviours.map((b) => (
              <Behaviour key={b.id} c={c} b={b} controls={v.controls} />
            ))}
          </ul>
        </>
      )}
      {v.more && <p className="pan-line muted">{v.more}</p>}
      {v.whatHappens && (
        <section className="pan-section">
          <Label as="h3">{v.whatHappens.title}</Label>
          {v.whatHappens.sections.map((s) => (
            <p key={s.title} className="cor-text">
              <b>{s.title}:</b> {s.text}
            </p>
          ))}
        </section>
      )}
      {v.borradores && v.borradores.sketches.length > 0 && (
        <section className="pan-section">
          <Label as="h3">{v.borradores.title}</Label>
          <div className="pan-sketches">
            {v.borradores.sketches.map((s) => (
              <div key={s.id} className="pan-option">
                <b>{s.title}</b>
                <span className="cor-text">{s.summary}</span>
                {s.keep && (
                  <Btn
                    kind="secondary"
                    small
                    disabled={keepOne.isPending || keepOne.isSuccess}
                    onClick={() => keepOne.mutate(s.id)}
                  >
                    {s.keep}
                  </Btn>
                )}
              </div>
            ))}
          </div>
          <Failed show={keepOne.isError} />
        </section>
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
      <textarea className="cor-textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={w.changesPlaceholder} aria-label={w.changesPlaceholder} maxLength={2000} />
      <Btn kind="secondary" small type="submit" disabled={!text.trim() || send.isPending}>
        {w.changesSend}
      </Btn>
      <Failed show={send.isError} />
    </form>
  );
};

const Acts = ({ id, acts, extra }: { id: string; acts: { action: "aceptar" | "fusionar" | "cambios"; label: string }[]; extra?: React.ReactNode }) => {
  const w = words(PANTALLA_WORDS);
  const act = useAct();
  const [changes, setChanges] = useState(false);
  const accept = acts.find((a) => a.action !== "cambios");
  const run = useMutation(act(() => api.actDecision(id, { action: accept!.action })));
  if (run.isSuccess) return <span className="cor-state ok">{w.done}</span>;
  return (
    <>
      <div className="pan-acts">
        {accept && (
          <Btn kind="amber" onClick={() => run.mutate()} disabled={run.isPending} data-control="aceptar">
            {accept.label}
          </Btn>
        )}
        {acts.some((a) => a.action === "cambios") && !changes && (
          <Btn kind="secondary" onClick={() => setChanges(true)} data-control="pedir-cambios">
            {acts.find((a) => a.action === "cambios")!.label}
          </Btn>
        )}
        {extra}
      </div>
      {changes && <ChangesForm id={id} onDone={() => setChanges(false)} />}
      <Failed show={run.isError} />
    </>
  );
};

const ListoCard = ({ c }: { c: Narrow<"listo"> }) => {
  const w = words(PANTALLA_WORDS);
  const v = listoCard(c);
  return (
    <article className="cor-card you pan-card" data-card="listo">
      <Head title={v.title} project={v.project} />
      <p className="cor-text">{v.lead}</p>
      <VideoPrueba slug={c.project} taskKey={c.key} />
      <Acts
        id={c.id}
        acts={v.acts}
        extra={
          <>
            {c.preview_url && v.previewLabel && (
              <a className="cor-btn quiet small" href={c.preview_url} target="_blank" rel="noreferrer">
                {v.previewLabel}
              </a>
            )}
            <BtnLink kind="link" to={linkTo({ slug: c.project, ver: { kind: "entrega", id: c.id } })}>
              {w.toCompania}
            </BtnLink>
          </>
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
  if (run.isSuccess) return <span className="cor-state ok">{w.done}</span>;
  return (
    <form
      className="pan-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) run.mutate();
      }}
      data-borrar
    >
      <p className="cor-text">
        {ask} <span className="pan-code">{code}</span>
      </p>
      <input className="cor-input" value={typed.name} onChange={(e) => setTyped({ ...typed, name: e.target.value })} aria-label={w.borrarName} placeholder={w.borrarName} autoComplete="off" />
      <input className="cor-input" value={typed.code} onChange={(e) => setTyped({ ...typed, code: e.target.value })} aria-label={w.borrarCode} placeholder={w.borrarCode} autoComplete="off" autoCapitalize="characters" maxLength={8} />
      <Btn kind="danger" type="submit" disabled={!ok || run.isPending} data-control="borrar">
        {label}
      </Btn>
      {run.isError && <p className="pan-bad">{w.borrarWrong}</p>}
    </form>
  );
};

const SiempreCard = ({ c }: { c: Narrow<"siempre"> }) => {
  const v = siempreCard(c);
  return (
    <article className="cor-card you pan-card" data-card="siempre">
      <Head title={v.title} project={v.project} />
      {v.why.map((x) => (
        <p key={x} className="pan-warn">
          {x}
        </p>
      ))}
      <VideoPrueba slug={c.project} taskKey={c.key} />
      {v.borrar && <BorrarForm id={c.id} {...v.borrar} />}
      <Acts id={c.id} acts={v.acts} />
    </article>
  );
};

const PublicarCard = ({ c }: { c: Narrow<"publicar"> }) => {
  const v = publicarCard(c);
  return (
    <article className="cor-card you pan-card" data-card="publicar">
      <Head title={v.title} project={ownerLine(c.project_title)} />
      <p className="cor-text">{v.steps}</p>
      {v.dbWarning && (
        <p className="pan-warn" data-db-warning>
          {v.dbWarning}
        </p>
      )}
      <p className={v.canUndo ? "pan-ok" : "pan-bad"} data-undo={v.canUndo ? "si" : "no"}>
        {v.undo}
      </p>
      <div className="pan-acts">
        {/* Compañía's own Publicar sheet: the backup, the SQL review and the migration hold all live there. */}
        <BtnLink kind="amber" to={`/ceo?hoja=${encodeURIComponent(`publicar:${c.project}`)}`} data-control="publicar">
          {v.act}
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
      <Head title={v.title} project={ownerLine(c.project_title)} />
      <p className="cor-text">{v.lead}</p>
      <p className="pan-ok">{v.undo}</p>
      <div className="pan-acts">
        <BtnLink kind="secondary" to={to} data-control="deshacer">
          {v.act}
        </BtnLink>
      </div>
    </article>
  );
};

const PensarloCard = ({ c }: { c: Narrow<"pensarlo"> }) => {
  const v = pensarloCard(c);
  const act = useAct();
  const answer = useMutation(act((n: number) => api.actDecision(c.id, { action: "elegir", option: n })));
  return (
    <article className="cor-card you pan-card" data-card="pensarlo">
      <Head title={v.title} project={ownerLine(c.project_title)} />
      <p className="cor-text">{v.lead}</p>
      <p className="cor-text">
        <q>{v.question}</q>
      </p>
      <div className="pan-options">
        {v.options.map((o) => (
          <div key={o.n} className={`pan-option ${o.picked ? "picked" : ""}`}>
            <b>{o.title}</b>
            {o.lines.map((l) => (
              <span key={l} className="cor-text">
                {l}
              </span>
            ))}
            {answer.isSuccess ? null : (
              <Btn
                kind={o.picked ? "amber" : "secondary"}
                small
                disabled={answer.isPending}
                onClick={() => answer.mutate(o.n)}
              >
                {o.act}
              </Btn>
            )}
          </div>
        ))}
      </div>
      <p className="pan-line muted">{v.pick}</p>
      {answer.isSuccess && <span className="cor-state ok">{words(PANTALLA_WORDS).done}</span>}
      <Failed show={answer.isError} />
    </article>
  );
};

const PreguntaCard = ({ c }: { c: ScreenQuestionCard }) => {
  const w = words(PANTALLA_WORDS);
  const v = preguntaCard(c);
  const act = useAct();
  const [text, setText] = useState("");
  const answer = useMutation(act((n: number | null) => (n ? api.actDecision(c.id, { action: "elegir", option: n }) : api.actDecision(c.id, { action: "responder", text: text.trim() }))));
  return (
    <article className="cor-card you pan-card" data-card="pregunta">
      <Head title={v.title} project={v.project} />
      {answer.isSuccess ? (
        <span className="cor-state ok">{w.done}</span>
      ) : (
        <>
          {v.options.length > 0 && (
            <div className="pan-acts">
              {v.options.map((o) => (
                <Btn
                  key={o.n}
                  kind="secondary"
                  small
                  disabled={answer.isPending}
                  onClick={() => answer.mutate(o.n)}
                >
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
            <textarea className="cor-textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={v.placeholder} aria-label={v.placeholder} maxLength={2000} />
            <Btn kind="secondary" small type="submit" disabled={!text.trim() || answer.isPending}>
              {v.send}
            </Btn>
          </form>
        </>
      )}
      <Failed show={answer.isError} />
    </article>
  );
};

const CardView = ({ c, now }: { c: Card; now: number }) => {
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
    case "pensarlo":
      return <PensarloCard c={c} />;
    case "pregunta":
      return <PreguntaCard c={c} />;
  }
};

export const TeTocaPlace = ({ read }: { read: ScreenRead }) => {
  const w = words(PANTALLA_WORDS);
  const now = new Date(read.now).getTime();
  const groups = teTocaGroups(read.cards);
  return (
    <section className="pan-group" aria-label={w.teTocaTitle} data-te-toca>
      <h1 className="pan-title">{w.teTocaTitle}</h1>
      <p className="pan-sub">{teTocaHead(read.cards)}</p>
      {groups.map((g) => (
        <div key={g.place} className="pan-group" data-place={g.place}>
          <Label as="h2" tone={g.place === "antes" ? "violet" : "amber"}>
            {g.title}
          </Label>
          {g.cards.map((c) => (
            <CardView key={c.id} c={c} now={now} />
          ))}
        </div>
      ))}
      {read.elsewhere > 0 && (
        <BtnLink kind="link" to="/ceo">
          {w.toCompania}
        </BtnLink>
      )}
    </section>
  );
};
