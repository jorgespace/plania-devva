// PLA-I62-4: one thing that waits on the owner, as a card (boards A2 and A6, Pendientes). Every kind that exists
// today, with /ceo's own actions (components/compania/v2.tsx, edificio/plan.tsx, file-step.tsx):
//   entrega (pr, deliverable)  Aceptar (held while its hold says why), Ver antes y después, Pedir ajuste; a failed
//                              run offers «Que <dueño> vuelva a probar» (verificar); the project's «Se aprueba sola»
//                              switches and why the last one was not accepted by itself.
//   plan                       its steps, the PO's questions with the suggestion marked, the check list to edit;
//                              Empezar, Cambiar algo (one line to the PO), Después, Cancelar.
//   pregunta / opciones        the options (the suggested or recommended one chosen), Responder; combinations;
//                              Cambiar algo writes an answer of his own.
//                              Descartar (PLA-197) closes it with no answer, after one in-place confirm.
//   paso tuyo                  Hecho and Aplazar; a file step adds its lines to the PR (aplicar) or Ya lo hice yo.
//   publicar                   Publicar (the release sheet).
// Answered: the card says what was done, in place.
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Decision, OrgProject } from "@/lib/api";
import { seatName } from "@/lib/corriente";
import { Enlazado } from "./ficha-texto";
import { acceptWords, evidenciaWords } from "@/lib/evidencia";
import { hasShots, shotOf } from "@/lib/probador";
import { FotoMini } from "./fotos-cambio";
import { checksText, evidenceText, ordered, previewPart, releaseText, stateText } from "@/lib/v2";
import { getLanguage, words, type Language } from "@/lib/i18n";
import { PENDIENTE_WORDS } from "@/lib/pendiente-words";
import { autoView } from "@/lib/aprobar-sola";
import { cierreHallazgos, cierreQaLinea, type CierreCard } from "@/lib/cierre";
import { AL_FINAL_WORDS, OK_OPTION, asumidoRows, esFinal, pieFijo, type FinalCard } from "@/lib/al-final";
import { FotosFinal } from "./fotos-final";
import type { CorrienteActs } from "./acts";
import { Ajuste } from "./ajuste";
import { Btn, Label, Logo, Switch, You } from "./parts";
import { useProbadorRead } from "./reads";
import { CnIcon } from "./cn-icons";

export type PendLinks = { entrega: (d: Decision) => string; publicar: (d: Decision) => string; project: (slug: string) => string };

export function kindWord(d: Decision, language: Language = getLanguage()): string {
  const w = words(PENDIENTE_WORDS, language).kind;
  const who = d.asker ? seatName(d.asker.role) : null;
  if (isLightIdea(d)) return w.light;
  switch (d.kind) {
    case "deliverable":
    case "pr":
      return d.actions.includes("verificar") && d.hold ? w.failed : w.delivery(who);
    case "plan":
      return w.plan(who);
    case "proposal":
      return w.options(who);
    case "question":
      return w.question(who);
    case "release":
      return w.release;
    case "leccion":
      return w.lesson(who);
    default:
      return d.file_step ? w.fileStep : w.step;
  }
}

// Plania Light (src/light/ideas.ts): an idea left on Light, id x-<its id>.
export const isLightIdea = (d: Decision) => d.id.startsWith("x-");

const isDelivery = (d: Decision) => d.kind === "deliverable" || d.kind === "pr";

/** The project's accept-by-itself switches, as on the building's evidence card (PLA-I40-7, PLA-I52-7). */
// PLA-I101-5: said is the hold the card above already leads with; the same reason is not written twice.
export const AutoSwitches = ({ p, acts, compact, said }: { p: OrgProject; acts: CorrienteActs; compact?: boolean; said?: string | null }) => {
  const on = !!p.auto_accept?.on;
  const invisible = !!p.auto_accept?.invisible;
  const busy = acts.busy === `${p.slug}:auto`;
  const w = words(PENDIENTE_WORDS);
  // PLA-303: one rule (lib/aprobar-sola.ts): under one review per module the rule comes first and the switch names
  // only what it adds.
  const v = autoView(p.auto_accept, { compact });
  if (said && !p.auto_accept?.entra && p.auto_accept?.hold === said) v.status = null;
  return (
    <div className="cor-pend-auto" data-auto={p.slug}>
      {!compact && <Label>{w.inProject(p.title)}</Label>}
      {/* PLA-359: beside a delivery (compact) the module rule is behind a click: the decision box above comes first. */}
      {v.rule &&
        (compact ? (
          <details data-auto-modulo>
            <summary>{w.moduloHow}</summary>
            <p>{v.rule}</p>
          </details>
        ) : (
          <p data-auto-modulo>{v.rule}</p>
        ))}
      <Switch on={on} label={v.label} onChange={(x) => acts.autoAccept(p.slug, x)} disabled={busy} data-control="aceptar-sola" />
      {v.invisible && <Switch on={invisible} label={w.autoInvisible} onChange={(x) => acts.autoInvisible(p.slug, x)} disabled={busy} data-control="aceptar-invisible" />}
      {v.status ? <p data-auto-hold={p.auto_accept?.entra ? undefined : ""} data-auto-entra={p.auto_accept?.entra ? "" : undefined}>{v.status}</p> : v.hint && <p>{v.hint}</p>}
    </div>
  );
};

/** PLA-I109-3: the builder's photo of the change (its first view, at desktop width, framed on the part that changed);
 *  a click opens the Entrega. No photo, nothing drawn: the evidence line says why. */
export const Shots = ({ p, d, to }: { p: OrgProject; d: Decision; to: string }) => {
  const read = useProbadorRead(p.slug, d.ref);
  const f = shotOf(read.data);
  if (!f) return null;
  return (
    <Link className="cor-pend-shots" to={to} data-shots aria-label={words(PENDIENTE_WORDS).shotsAria(d.ref ?? d.title)}>
      <span className="cor-shot" data-shot="cambio">
        <FotoMini f={f} />
      </span>
    </Link>
  );
};

type ShapeChoice = { shape: "ticket" | "extend" | "initiative"; parent?: string; label: string; suggested: boolean };

/** PLA-I88-18: the shapes an order's plan can take: one ticket (one step only), a new initiative, or added to an open
 *  initiative (the one the PO named first). The PO's choice is marked suggested. */
export function shapeChoices(plan: NonNullable<Decision["plan"]>, w: (typeof PENDIENTE_WORDS)["es"]): ShapeChoice[] {
  const s = plan.shape;
  if (!s) return [];
  const now = s.now;
  const out: ShapeChoice[] = [];
  if (plan.steps.length === 1) out.push({ shape: "ticket", label: w.shapeAs.ticket, suggested: now === "ticket" });
  out.push({ shape: "initiative", label: w.shapeAs.initiative, suggested: now === "initiative" });
  const inis = s.parent && !s.open.some((i) => i.key === s.parent!.key) ? [s.parent, ...s.open] : s.open;
  for (const i of inis.slice(0, 4)) out.push({ shape: "extend", parent: i.key, label: w.shapeAs.extend(i.title), suggested: now === "extend" && s.parent?.key === i.key });
  return out;
}

/** A leg's plan: steps, the PO's questions (suggestion marked) and the check list, editable before Empezar. */
const PlanBox = ({ d, acts }: { d: Decision; acts: CorrienteActs }) => {
  const plan = d.plan!;
  const qs = plan.questions ?? [];
  const [answers, setAnswers] = useState<number[]>(qs.map((q) => q.suggested));
  const [list, setList] = useState<string[]>([...(plan.checklist ?? [])]);
  const [changing, setChanging] = useState(false);
  const [text, setText] = useState("");
  // PLA-I88-18: the shape the PO chose for an order's plan, changeable before Empezar.
  const [shape, setShape] = useState<{ shape: "ticket" | "extend" | "initiative"; parent?: string } | null>(plan.shape?.now ? { shape: plan.shape.now, ...(plan.shape.parent ? { parent: plan.shape.parent.key } : {}) } : null);
  const busy = acts.decisions.busy?.id === d.id;
  const leg = !!plan.leg;
  const w = words(PENDIENTE_WORDS);
  const shapes = shapeChoices(plan, w);
  return (
    <>
      {plan.understood && (
        <p className="cor-text" data-plan-understood>
          <b>{w.understood}</b> {plan.understood}
        </p>
      )}
      <div className="cor-plan" data-plan={d.id}>
        <div>
          <Label>{w.steps(plan.steps.length)}</Label>
          <ol>
            {plan.steps.map((s, i) => (
              <li key={i} title={w.doneWhen(s.done_when)}>
                {s.title}
              </li>
            ))}
          </ol>
        </div>
        {plan.shape && d.actions.includes("empezar") && shapes.length > 0 && (
          <div className="cor-plan-q" role="radiogroup" aria-label={w.shape} data-plan-shape={shape ? (shape.parent ? `extend-${shape.parent}` : shape.shape) : "none"}>
            <Label>{w.shape}</Label>
            <span className="cor-opts">
              {shapes.map((o) => {
                const on = !!shape && shape.shape === o.shape && (shape.parent ?? null) === (o.parent ?? null);
                return (
                  <button key={`${o.shape}-${o.parent ?? ""}`} type="button" role="radio" aria-checked={on} className="cor-opt" onClick={() => setShape({ shape: o.shape, ...(o.parent ? { parent: o.parent } : {}) })} disabled={busy} data-shape={o.parent ? `extend-${o.parent}` : o.shape}>
                    {o.label}
                    {o.suggested && <small>{w.suggested}</small>}
                  </button>
                );
              })}
            </span>
          </div>
        )}
        {plan.shape?.initiative && !d.actions.includes("empezar") && (
          <p className="cor-cap" data-plan-made>
            {w.shapeMade(plan.shape.initiative)}
          </p>
        )}
        {qs.length > 0 && (
          <div className="cor-plan-q">
            <Label>{w.poQuestions(qs.length)}</Label>
            {qs.map((q, i) => (
              <div key={i} role="radiogroup" aria-label={q.text} className="cor-plan-q">
                <span>{q.text}</span>
                <span className="cor-opts">
                  {q.options.map((o, k) => (
                    <button key={k} type="button" role="radio" aria-checked={answers[i] === k} className="cor-opt" onClick={() => setAnswers((a) => a.map((x, j) => (j === i ? k : x)))} disabled={busy}>
                      {o}
                      {k === q.suggested && <small>{w.suggested}</small>}
                    </button>
                  ))}
                </span>
              </div>
            ))}
          </div>
        )}
        {leg && (
          <div>
            <Label>{w.checklist}</Label>
            {list.map((c, i) => (
              <input key={i} className="cor-input" value={c} maxLength={200} aria-label={w.checkItem(i + 1)} onChange={(e) => setList((l) => l.map((v, j) => (j === i ? e.target.value : v)))} disabled={busy} />
            ))}
          </div>
        )}
      </div>
      <div className="cor-acts">
        {d.actions.includes("empezar") && (
          <Btn kind="primary" onClick={() => acts.decisions.decide(d, { action: "empezar", ...(leg ? { answers, checklist: list.map((c) => c.trim()) } : {}), ...(!leg && shape ? shape : {}) }, "plan-empezar")} disabled={busy} data-action="empezar">
            {busy && acts.decisions.busy?.key === "plan-empezar" ? "…" : w.start}
          </Btn>
        )}
        {d.actions.includes("cambiar") && (
          // An order's plan hands its words back to the ask box at once; a leg's plan takes one line for the PO.
          <Btn kind="secondary" aria-expanded={leg ? changing : undefined} onClick={() => (leg ? setChanging((x) => !x) : acts.decisions.decide(d, { action: "cambiar" }, "cambiar"))} disabled={busy} data-action="cambiar">
            {w.change}
          </Btn>
        )}
        {d.actions.includes("despues") && (
          <Btn kind="quiet" onClick={() => acts.decisions.decide(d, { action: "despues" }, "plan-despues")} disabled={busy} data-action="despues">
            {w.later}
          </Btn>
        )}
        {d.actions.includes("cancelar") && (
          <Btn kind="quiet" onClick={() => acts.decisions.decide(d, { action: "cancelar" }, "cancelar")} disabled={busy} data-action="cancelar">
            {w.cancel}
          </Btn>
        )}
      </div>
      <p className="cor-cap">{evidenciaWords().approve.plan.hint}</p>
      {changing && (
        <form
          className="cor-ajuste-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            acts.decisions.decide(d, { action: "cambiar", text: text.trim() }, "plan-cambiar");
            setChanging(false);
          }}
        >
          <input className="cor-input" value={text} maxLength={500} placeholder={w.changePlaceholder} aria-label={w.changeAria} onChange={(e) => setText(e.target.value)} disabled={busy} />
          <Btn kind="secondary" type="submit" disabled={busy || !text.trim()}>
            {w.sendToPo}
          </Btn>
        </form>
      )}
    </>
  );
};

/** Options to pick (a proposal or a question): the recommended one chosen; Responder sends it. */
// hint (PLA-I106-2): inside the ficha's frame, a line beside the actions saying what answering sets off.
// pie (PLA-349): on the final card with photos the answer stays at the foot of the view while the card scrolls.
const Options = ({ d, acts, hint = null, publicar = null, pie = false }: { d: Decision; acts: CorrienteActs; hint?: string | null; publicar?: string | null; pie?: boolean }) => {
  const navigate = useNavigate();
  const options = ordered(d);
  const [pick, setPick] = useState<number | null>(options.find((o) => o.recommended)?.n ?? options[0]?.n ?? null);
  const [own, setOwn] = useState(false);
  const [text, setText] = useState("");
  // PLA-197: Descartar asks once, in place, before it closes the card.
  const [dismissing, setDismissing] = useState(false);
  const busy = acts.decisions.busy?.id === d.id;
  const w = words(PENDIENTE_WORDS);
  const body = (
    <>
      {options.length > 0 && (
        <div className="cor-opts" role="radiogroup" aria-label={w.options} data-options={options.length}>
          {options.map((o) => (
            <button key={o.n} type="button" role="radio" aria-checked={pick === o.n} className="cor-opt" onClick={() => setPick(o.n)} disabled={busy} data-option={o.n} title={[o.effect, o.cost].filter(Boolean).join(" · ") || undefined}>
              {o.label}
              {o.recommended && <small>{d.kind === "proposal" ? w.recommended : w.suggested}</small>}
            </button>
          ))}
        </div>
      )}
      {d.kind === "proposal" && d.recommended_reason && <p className="cor-cap">{w.recommends(d.recommended_reason)}</p>}
      <div className="cor-acts">
        {options.length > 0 && d.actions.includes("elegir") && (
          <Btn kind="primary" disabled={busy || pick === null} onClick={() => pick !== null && acts.decisions.decide(d, { action: "elegir", option: pick }, `elegir-${pick}`)} data-action="elegir">
            {busy ? "…" : w.answer}
          </Btn>
        )}
        {/* PLA-I108-6: the owner's one card for an initiative: approving and publishing sit together, and publishing is
            still his (the release sheet opens for him to confirm; nothing is published by this click). */}
        {publicar && esFinal(d) && d.actions.includes("elegir") && options.some((o) => o.n === OK_OPTION) && (
          <Btn
            kind="secondary"
            disabled={busy}
            title={words(AL_FINAL_WORDS).aprobarPublicarHint}
            onClick={() => {
              acts.decisions.decide(d, { action: "elegir", option: OK_OPTION }, "aprobar-publicar");
              void navigate(publicar);
            }}
            data-action="aprobar-publicar"
          >
            {words(AL_FINAL_WORDS).aprobarPublicar}
          </Btn>
        )}
        {(d.combinable ?? []).map((set) => (
          <Btn key={set.join("+")} kind="secondary" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "elegir", option: set }, `combo-${set.join("+")}`)} data-action="combo">
            {set.join(" + ")}
          </Btn>
        ))}
        {d.actions.includes("responder") && (
          <Btn
            kind={options.length ? "quiet" : "primary"}
            aria-expanded={own}
            onClick={() => {
              setOwn((x) => !x);
              setDismissing(false);
            }}
            disabled={busy}
            data-action="responder"
          >
            {options.length ? w.change : w.answer}
          </Btn>
        )}
        {d.actions.includes("descartar") && (
          <Btn
            kind="quiet"
            aria-expanded={dismissing}
            onClick={() => {
              setDismissing((x) => !x);
              setOwn(false);
            }}
            disabled={busy}
            data-action="descartar"
          >
            {w.dismiss}
          </Btn>
        )}
        {hint && (
          <span className="cor-pend-hint" data-al-responder>
            {hint}
          </span>
        )}
      </div>
      {dismissing && (
        <div className="cor-ajuste-row" role="group" aria-label={w.dismiss} data-control="descartar-confirmar">
          <p className="cor-cap">{w.dismissAsk(d.kind === "proposal")}</p>
          <Btn
            kind="secondary"
            disabled={busy}
            onClick={() => {
              acts.decisions.decide(d, { action: "descartar" }, "descartar");
              setDismissing(false);
            }}
            data-action="descartar-si"
          >
            {w.dismissYes}
          </Btn>
          <Btn kind="quiet" disabled={busy} onClick={() => setDismissing(false)} data-action="descartar-no">
            {w.dismissNo}
          </Btn>
        </div>
      )}
      {own && (
        <form
          className="cor-ajuste-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim().length < 2) return;
            acts.decisions.decide(d, { action: "responder", text: text.trim() }, "responder");
            setOwn(false);
            setText("");
          }}
        >
          <input className="cor-input" value={text} maxLength={2000} placeholder={w.yourAnswer} aria-label={w.yourAnswer} onChange={(e) => setText(e.target.value)} autoFocus />
          <Btn kind="secondary" type="submit" disabled={text.trim().length < 2}>
            {w.send}
          </Btn>
        </form>
      )}
    </>
  );
  return pie ? (
    <div className="cor-pend-pie" data-pie>
      {body}
    </div>
  ) : (
    body
  );
};

/** PLA-299: what was done, kept inside the card. The label («✓ Respondiste», «✓ Elegiste 1») stays a small capital
 * label; what follows (the owner's own answer, an option's text) is a normal sentence that wraps, clamped to two
 * lines. Only when it is cut does it become a button that shows all of it. Before, the whole line was one unbroken
 * capital line that ran out of the card. */
const DoneLine = ({ state }: { state: NonNullable<Decision["state"]> }) => {
  const [open, setOpen] = useState(false);
  const [cutOff, setCutOff] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);
  const conflict = !!state.result?.conflict;
  const text = stateText(state);
  const cut = text.indexOf(" · ");
  const head = cut < 0 ? text : text.slice(0, cut);
  const tail = cut < 0 ? "" : text.slice(cut + 3);
  // One element all along (swapping span and button lost the measurement): it only acts as a button when cut.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (el.getAttribute("aria-expanded") === "true") return;
      setCutOff(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [tail]);
  const toggle = cutOff || open;
  return (
    // PLA-I82-27: a delivery Plania sent back to be brought up to date is not done: no check mark.
    <p className={`cor-state ${conflict ? "amber" : "ok"} cor-done`} data-state={state.action} data-conflict={conflict ? "" : undefined}>
      <span className="cor-done-h">
        {conflict ? "" : "✓ "}
        {head}
      </span>
      {tail && (
        <span
          ref={ref}
          className={`cor-done-t${toggle ? " can-open" : ""}`}
          {...(toggle
            ? {
                role: "button",
                tabIndex: 0,
                "aria-expanded": open,
                title: open ? undefined : tail,
                onClick: () => setOpen((x) => !x),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setOpen((x) => !x);
                  }
                },
                "data-control": "estado-completo",
              }
            : {})}
        >
          {tail}
        </span>
      )}
    </p>
  );
};

/** A file step: the file and its lines, editable; Agregar al PR y marcar hecho, or Ya lo hice yo. */
const FileBox = ({ d, acts }: { d: Decision & { file_step: NonNullable<Decision["file_step"]> }; acts: CorrienteActs }) => {
  const f = d.file_step;
  const [path, setPath] = useState(f.path);
  const [lines, setLines] = useState(f.lines);
  const n = f.pr_url ? (/\/pull\/(\d+)/.exec(f.pr_url)?.[1] ?? null) : null;
  const busy = acts.decisions.busy?.id === d.id;
  const working = busy && acts.decisions.busy?.key === "aplicar";
  const w = words(PENDIENTE_WORDS);
  return (
    <div className="cor-file" data-file-step={f.source}>
      <p className="cor-text">
        {w.fileIntro(n)}
        {f.source === "text" ? w.fileFromText : ""}
      </p>
      <label className="cor-file-l" htmlFor={`fp-${d.id}`}>
        {w.filePath}
      </label>
      <input id={`fp-${d.id}`} className="cor-input" value={path} onChange={(e) => setPath(e.target.value)} disabled={busy} spellCheck={false} data-control="archivo-ruta" />
      <label className="cor-file-l" htmlFor={`fl-${d.id}`}>
        {w.fileLines}
      </label>
      <textarea id={`fl-${d.id}`} className="cor-textarea" rows={Math.min(8, Math.max(3, lines.split("\n").length + 1))} value={lines} onChange={(e) => setLines(e.target.value)} disabled={busy} spellCheck={false} data-control="archivo-lineas" />
      {working && (
        <p className="cor-cap" role="status">
          {w.adding(path.trim())}
        </p>
      )}
      <div className="cor-acts">
        <Btn kind="primary" disabled={busy || !path.trim() || !lines.trim()} onClick={() => acts.decisions.decide(d, { action: "aplicar", path: path.trim(), lines }, "aplicar")} data-action="aplicar">
          {working ? w.addingShort : w.addToPr(n)}
        </Btn>
        {d.actions.includes("hecho") && (
          <Btn kind="quiet" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "hecho" }, "hecho")} data-action="hecho">
            {w.didItMyself}
          </Btn>
        )}
      </div>
    </div>
  );
};

// PLA-296: here, the card inside its own project (a ficha, the project's decision view): no project chip.
// PLA-I106-2: frame, the card inside the ficha's frame (.fi): an address in the question is a named link and the
// actions say what answering sets off. Everywhere else the card is as it was.
export const Pendiente = ({ d, p, acts, links, big = false, here = false, frame = false }: { d: Decision; p: OrgProject | null; acts: CorrienteActs; links: PendLinks; big?: boolean; here?: boolean; frame?: boolean }) => {
  const [ajuste, setAjuste] = useState(false);
  const busy = acts.decisions.busy?.id === d.id;
  const error = acts.decisions.errors[d.id];
  const delivery = isDelivery(d);
  // PLA-274: the same read as the card's photo (Shots, same query key), so the evidence line knows whether the
  // card shows photos. Only the big card draws them.
  const shots = useProbadorRead(p?.slug ?? "", big && delivery && p ? d.ref : null);
  const preview = previewPart(d, big && delivery && !!p && hasShots(shots.data));
  const accept = d.actions.find((a) => a === "fusionar" || a === "aceptar");
  const checks = checksText(d);
  const release = releaseText(d);
  const fileStep = d.file_step && d.actions.includes("aplicar") ? (d as Decision & { file_step: NonNullable<Decision["file_step"]> }) : null;
  const failed = delivery && d.actions.includes("verificar") && !!d.hold && !d.verify;
  // PLA-I82-8 (guided test 4): the owner reads the work by its title; ticket keys stay off the card (CLAUDE.md rule 9).
  // PLA-297: a question reads whole (its title is the first 200 characters of it).
  const title = d.kind === "question" && d.body?.trim() ? d.body.trim() : d.title;
  const w = words(PENDIENTE_WORDS);
  const why = delivery ? (d.hold ? null : accept ? acceptWords(d, { seen: true }).hint : null) : d.kind === "release" ? release : d.detail;
  return (
    <article className={`cor-pend ${big ? "big" : ""} ${d.state ? "done" : ""}`} data-pendiente={d.id} data-kind={d.kind} aria-label={`${kindWord(d)}: ${d.title}`}>
      <div className="cor-pend-top">
        <You small={!big} />
        {p && !here && (
          <Link className="cor-pend-proj" to={links.project(p.slug)}>
            <Logo slug={p.slug} title={p.title} size="sm" />
            {p.title}
          </Link>
        )}
        <Label tone="amber">{kindWord(d)}</Label>
      </div>
      <div className="cor-pend-main">
        <div className="cor-pend-text">
          {/* PLA-I107: inside a ficha the card sits under the page's headings, never beside the page's own title.
              PLA-349: an h3, not an h4: on Resumen the page's headings are h2 and an h4 skipped a level (axe). */}
          {frame ? (
            <h3 className="cor-pend-title">
              <Enlazado text={title} />
            </h3>
          ) : (
            <h2 className="cor-pend-title">{title}</h2>
          )}
          {why && <p className="cor-text">{frame ? <Enlazado text={why} /> : why}</p>}
          {failed && (
            <p className="cor-text">
              <span className="cor-state bad">{d.hold}</span> {w.retryHint}
            </p>
          )}
          {checks && (
            <p className="cor-cap" data-checks={checks.open ? "open" : "done"}>
              {checks.text}
            </p>
          )}
          {delivery && (() => {
            const ev = evidenceText(d);
            if (!ev && !preview) return null;
            return (
              <p className="cor-cap" data-evidence data-tone={ev?.tone}>
                {ev && <span className="cor-ev-t">{ev.text}</span>}
                {ev && preview && " · "}
                {preview === "none" ? (
                  <span data-no-preview>{w.noPreview}</span>
                ) : preview ? (
                  <a className="cor-inline" href={preview.href} target="_blank" rel="noreferrer" data-control="vista-previa">
                    {w.seePreview}
                  </a>
                ) : null}
              </p>
            );
          })()}
          {d.state ? (
            // PLA-I82-27: a delivery Plania sent back to be brought up to date is not done: no check mark.
            <DoneLine state={d.state} />
          ) : (
            <>
              {d.kind === "plan" && d.plan && <PlanBox d={d} acts={acts} />}
              {/* PLA-I109-3: a module review shows every step's photos of the change before its options. */}
              {d.kind === "question" && d.fotos && <FotosFinal f={d.fotos} />}
              {/* PLA-I99-4: and the initiative's close: the whole photo set and what QA found. */}
              {d.kind === "question" && d.cierre && <Cierre c={d.cierre} />}
              {/* PLA-I108-6: and what was decided for him while it was built. */}
              {d.kind === "question" && d.final && <Asumido f={d.final} />}
              {(d.kind === "proposal" || d.kind === "question") && <Options d={d} acts={acts} hint={frame ? w.afterAnswer(d.asker ? seatName(d.asker.role) : null) : null} publicar={d.final ? links.publicar(d) : null} pie={pieFijo(d)} />}
              {fileStep && <FileBox d={fileStep} acts={acts} />}
              {delivery && (
                <>
                  <div className="cor-acts">
                    {accept && (
                      <Btn kind="primary" disabled={busy || !!d.hold} title={d.hold ?? acceptWords(d).aria} aria-label={acceptWords(d).aria} onClick={() => acts.decisions.decide(d, { action: accept }, "aceptar")} data-action={accept}>
                        {busy && acts.decisions.busy?.key === "aceptar" ? "…" : w.accept}
                      </Btn>
                    )}
                    {d.actions.includes("verificar") && (
                      <Btn kind={accept ? "secondary" : "primary"} disabled={busy} onClick={() => acts.decisions.decide(d, { action: "verificar" }, "verificar")} data-action="verificar">
                        {w.retry(d.asker ? seatName(d.asker.role) : null)}
                      </Btn>
                    )}
                    <Link className="cor-btn secondary" to={links.entrega(d)} data-control="ver-entrega">
                      <CnIcon name="img" size={15} />
                      {w.seeBeforeAfter}
                    </Link>
                    {d.actions.includes("cambios") && (
                      <Btn kind="quiet" aria-expanded={ajuste} onClick={() => setAjuste((x) => !x)} disabled={busy} data-action="cambios">
                        {w.askFix}
                      </Btn>
                    )}
                  </div>
                  {d.hold && !failed && (
                    <span className={`cor-hold ${d.verify ? "wait" : ""}`} role={d.verify ? "status" : undefined} data-hold>
                      {d.hold}
                    </span>
                  )}
                  {/* PLA-303: under one review per module, why this delivery waits for the owner instead of going in by itself. */}
                  {!d.hold && d.sola && !d.sola.entra && d.sola.motivo && (
                    <span className="cor-hold wait" data-sola-motivo>
                      {d.sola.motivo}
                    </span>
                  )}
                  {ajuste && <Ajuste d={d} acts={acts} onDone={() => setAjuste(false)} />}
                </>
              )}
              {(d.kind === "action" || d.kind === "step") && !fileStep && !isLightIdea(d) && (
                <div className="cor-acts">
                  {d.actions.includes("hecho") && (
                    <Btn kind="primary" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "hecho" }, "hecho")} data-action="hecho">
                      {busy && acts.decisions.busy?.key === "hecho" ? "…" : w.done}
                    </Btn>
                  )}
                  {d.actions.includes("aplazar") && (
                    <Btn kind="quiet" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "aplazar" }, "aplazar")} data-action="aplazar">
                      {w.postpone}
                    </Btn>
                  )}
                </div>
              )}
              {isLightIdea(d) && d.actions.length > 0 && (
                <div className="cor-acts">
                  <Btn kind="primary" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "forma" }, "forma")} data-action="forma">
                    {busy && acts.decisions.busy?.key === "forma" ? "…" : w.lightShape}
                  </Btn>
                  <Btn kind="quiet" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "descartar" }, "descartar")} data-action="descartar">
                    {w.lightDrop}
                  </Btn>
                </div>
              )}
              {d.kind === "leccion" && d.actions.length > 0 && (
                <div className="cor-acts">
                  <Btn kind="primary" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "aprobar" }, "aprobar")} data-action="aprobar">
                    {busy && acts.decisions.busy?.key === "aprobar" ? "…" : w.lessonApprove}
                  </Btn>
                  <Btn kind="quiet" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "once" }, "once")} data-action="once">
                    {w.lessonOnce}
                  </Btn>
                  <Btn kind="quiet" disabled={busy} onClick={() => acts.decisions.decide(d, { action: "rechazar" }, "rechazar")} data-action="rechazar">
                    {w.lessonReject}
                  </Btn>
                </div>
              )}
              {d.kind === "release" && (
                <div className="cor-acts">
                  <Link className="cor-btn primary" to={links.publicar(d)} data-action="publicar">
                    <CnIcon name="rocket" size={15} />
                    {w.publish}
                  </Link>
                </div>
              )}
            </>
          )}
          {error && (
            <p className="cor-state bad" role="alert">
              {error}
            </p>
          )}
        </div>
        {big && delivery && p && <Shots p={p} d={d} to={links.entrega(d)} />}
      </div>
      {/* PLA-296: inside a ficha the project's own switches are noise; they stay on Te toca. */}
      {big && delivery && p && !d.state && !here && <AutoSwitches p={p} acts={acts} />}
    </article>
  );
};

/** One line for a card that waits behind the first: what it is, where, and Abrir. */
export const PendienteRow = ({ d, p, onOpen }: { d: Decision; p: OrgProject | null; onOpen: () => void }) => (
  <div className="cor-pend-row" data-pendiente-row={d.id}>
    <You small />
    {p && <Logo slug={p.slug} title={p.title} size="sm" />}
    <div className="cor-pend-text">
      <span className="cor-pend-title cor-ellipsis">{d.title}</span>
      <span className="cor-cap">{[p?.title, kindWord(d)].filter(Boolean).join(" · ")}</span>
    </div>
    {d.hold && <span className="cor-hold">{d.hold}</span>}
    <Btn kind="secondary" onClick={onOpen} data-control="abrir">
      {words(PENDIENTE_WORDS).open}
    </Btn>
  </div>
);

/** PLA-I108-6: «Lo que asumí» on the owner's one card: each open decision the product owner (or the plan) closed for
 *  him, the question and the answer taken. Shown only when something was assumed for him or the product owner approved
 *  steps; folded behind a click past three, so the card stays one screen. */
const Asumido = ({ f }: { f: FinalCard }) => {
  const [todo, setTodo] = useState(false);
  const w = words(AL_FINAL_WORDS);
  const rows = asumidoRows(f);
  if (!rows.length && !f.by_po) return null;
  const shown = todo ? rows : rows.slice(0, 3);
  return (
    <section className="cor-asumido" aria-label={w.asumidoCap} data-asumido={rows.length}>
      <Label>{w.asumidoCap}</Label>
      {rows.length === 0 ? (
        <p className="cor-cap">{w.asumidoNada}</p>
      ) : (
        <>
          <p className="cor-cap">{w.asumidoWho}</p>
          <ul className="cor-asumido-list">
            {shown.map((r, i) => (
              <li key={i}>
                <span className="cor-cap">{r.where}</span>
                <span className="cor-asumido-q">{r.question}</span>
                <span className="cor-asumido-a">{r.answer}</span>
              </li>
            ))}
          </ul>
          {rows.length > 3 && (
            <button type="button" className="cor-cierre-ver" aria-expanded={todo} onClick={() => setTodo(!todo)} data-control="asumido-ver">
              {todo ? words(PENDIENTE_WORDS).cierreOcultar : `${words(PENDIENTE_WORDS).cierreVer} (${rows.length})`}
            </button>
          )}
        </>
      )}
    </section>
  );
};

/** PLA-I99-4: the module review's part from the initiative's close. One screen at 100%: the photos are one row of small
 *  thumbnails that open large on click, and QA's findings fold behind one line, blocking ones first when open. The answer
 *  buttons under it stay in view at 1440x800 even with 12 photos and 8 findings. */
export function Cierre({ c }: { c: CierreCard }) {
  const w = words(PENDIENTE_WORDS);
  const qa = cierreQaLinea(c);
  const hallazgos = cierreHallazgos(c);
  const [abierto, setAbierto] = useState(false);
  return (
    // PLA-I109-3: no regression gallery: the close card says what QA found; the photos are the change's own (FotosFinal).
    <div className="cor-cierre">
      {qa && (
        <p className="cor-text cor-cierre-qa">
          {qa}
          {hallazgos.length > 0 && (
            <>
              {" · "}
              <button type="button" className="cor-cierre-ver" aria-expanded={abierto} onClick={() => setAbierto(!abierto)} data-control="cierre-hallazgos">
                {abierto ? w.cierreOcultar : w.cierreVer}
              </button>
            </>
          )}
        </p>
      )}
      {abierto && hallazgos.length > 0 && (
        <ul className="cor-cierre-hallazgos">
          {hallazgos.map((h, n) => (
            <li key={n} data-bloquea={h.bloquea ? "si" : "no"}>
              <span className="cor-cierre-etiqueta">{h.etiqueta}</span>
              <span className="cor-cierre-donde">{h.donde}</span>
              <span className="cor-text">{h.texto}</span>
              {h.lugar && <code className="cor-mono cor-cap">{h.lugar}</code>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
