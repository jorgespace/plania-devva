// PLA-I88-17: the brief card once its idea is planned. The line says what the PO made, its why sits under it, the keys
// open in Plania, and three buttons act on it: Empezar a construir, Cambiar forma (a small menu) and Deshacer.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { usePlanCard, usePlanInitiatives, type PlanIdeaProgress } from "@/lib/brief";
import { PLAN_CARD_WORDS, cardActions, cardKeys, cardLine, reshapeOptions, type ReshapeOption } from "@/lib/brief-plan-card";
import type { Language } from "@/lib/i18n";
import { Btn } from "./parts";

type Props = {
  plan: PlanIdeaProgress;
  language: Language;
  readOnly: boolean;
  fallback: string;
  links: { paso: (slug: string, key: string) => string; idea: (slug: string, key: string) => string };
};

export function PlannedIdea({ plan, language, readOnly, fallback, links }: Props) {
  const w = PLAN_CARD_WORDS[language];
  const act = usePlanCard();
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const inis = usePlanInitiatives(menu ? plan.request_id : null, menu ? plan.slug : null);
  const line = cardLine(plan);
  const can = cardActions(plan);
  const keys = cardKeys(plan);
  // «Ahora no» already says why in its line.
  const why = line?.kind === "notNow" ? null : plan.result?.why;
  const busy = act.isPending;
  const run = (action: "start" | "reshape" | "undo", o?: ReshapeOption) => {
    setMenu(false);
    setConfirm(false);
    act.mutate({ id: plan.request_id, code: plan.code, action, ...(o ? { shape: o.shape, initiative: o.initiative } : {}) });
  };
  // The menu waits for the open initiatives, so no option moves under the pointer when they arrive.
  // The card scrolls on its own: what opens under the buttons comes into view (it was cut off at 1440x800).
  const opened = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    opened.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [menu, confirm, inis.isPending]);
  const options = menu && !inis.isPending ? reshapeOptions(plan, inis.data?.initiatives ?? [], language) : [];
  const started = plan.result?.started ?? [];

  return (
    <div className="cor-bf-plan" data-brief="planned" data-shape={plan.result?.shape ?? plan.result?.status ?? "pending"}>
      <p className="cor-text" data-brief="outcome">
        {line ? w.line(line) : fallback}
      </p>
      {why && (
        <p className="cor-bf-note cor-bf-why" data-brief="why">
          <b>{w.why}:</b> {why}
        </p>
      )}
      {keys.length > 0 && (
        <div className="cor-bf-links" data-brief="plan-keys">
          {keys.map((k) => (
            <Link key={k} className="cor-btn link" to={k.includes("IDEA") ? links.idea(plan.slug, k) : links.paso(plan.slug, k)} data-see={k}>
              {k}
            </Link>
          ))}
        </div>
      )}
      {started.length > 0 && (
        <p className="cor-bf-note" data-brief="started">
          {w.started(started.join(", "))}
        </p>
      )}
      {act.isError && (
        <p className="cor-bf-note amber" role="alert" data-brief="plan-failed">
          {w.errors[(act.error as { code?: string } | null)?.code ?? ""] ?? w.failed}
        </p>
      )}
      {!readOnly && confirm && (
        <div className="cor-bf-ask" data-brief="undo-confirm" ref={opened}>
          <p className="cor-text">{w.undoConfirm}</p>
          <div className="cor-bf-row">
            <Btn kind="primary" disabled={busy} onClick={() => run("undo")} data-act="undo-yes">
              {busy ? w.working : w.undoYes}
            </Btn>
            <Btn kind="quiet" onClick={() => setConfirm(false)} data-act="undo-cancel">
              {w.cancel}
            </Btn>
          </div>
        </div>
      )}
      {!readOnly && !confirm && (can.start || can.reshape || can.undo) && (
        <div className="cor-bf-row" data-brief="plan-actions">
          {can.start && (
            <Btn kind="primary" disabled={busy} onClick={() => run("start")} data-act="plan-start">
              {busy && act.variables?.action === "start" ? w.working : w.start}
            </Btn>
          )}
          {can.reshape && (
            <Btn kind="secondary" disabled={busy} onClick={() => setMenu((m) => !m)} data-act="plan-reshape" aria-expanded={menu} aria-haspopup="true">
              {w.reshape}
            </Btn>
          )}
          {can.undo && (
            <Btn kind="quiet" disabled={busy} onClick={() => setConfirm(true)} data-act="plan-undo">
              {w.undo}
            </Btn>
          )}
        </div>
      )}
      {!readOnly && menu && (
        <div className="cor-bf-reshape" ref={opened} role="group" aria-label={w.menu} aria-busy={inis.isPending} data-brief="reshape-menu">
          {inis.isPending && <p className="cor-bf-note">{w.loading}</p>}
          {options.map((o) => (
            <button key={`${o.shape}-${o.initiative ?? ""}`} type="button" className="cor-opt" disabled={busy} onClick={() => run("reshape", o)} data-reshape={o.initiative ? `extend-${o.initiative}` : o.shape}>
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
