// PLA-I62-6: a paso's (or an initiative's) detail, opened from the project's list. PLA-I64-7 retired the board
// itself (the list's rows and levers took its place). PLA-209: the step's own page became a ficha (paso-ficha.tsx);
// this file keeps the pieces it shares: closing an initiative, a card's calls, the step's levers, Reabrir, the log line.
import { Trabajo } from "./trabajo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { toast } from "sonner";
import { ApiError, api, type Decision, type OrgProject, type ProjectTicket } from "@/lib/api";
import { actAria, actBusyKey, actLabel, cardActs, type CardAct } from "@/lib/etapas";
import { etapaWord, statusWord } from "@/lib/etapas";
import type { LogEntry } from "@/lib/types";
import type { CorrienteActs } from "./acts";
import { Btn, Key, Label, ReadError, State } from "./parts";
import { LOCALE } from "@/lib/locale";
import { words } from "@/lib/i18n";
import { TABLERO_WORDS } from "@/lib/tablero-words";
import { WAIVER_WORDS, waiverLine } from "@/lib/waiver";
import { TASK_PATCH_WORDS } from "@/lib/task-patch-words";
import { canReopen, prChip, reopenPatch } from "@/lib/paso";
import { useState, type FormEvent } from "react";

export type BoardLinks = { paso: (key: string) => string; iniciativa: (key: string) => string; entrega: (d: Decision) => string; sueltos: string; doc: (id: string) => string };

/** Close an initiative (PLA-I56-2): the server accepts it only when every step is Done and says what is open. */
export function useCerrar() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { slug: string; key: string; version: number }) => api.patchTask(v.slug, v.key, { status: "Done", version: v.version }),
    onSuccess: (_r, v) => {
      toast(words(TABLERO_WORDS).closed);
      void client.invalidateQueries({ queryKey: ["company"] });
      void client.invalidateQueries({ queryKey: ["projects"] });
      void client.invalidateQueries({ queryKey: ["task", v.slug] });
    },
    onError: (e) => {
      const open = e instanceof ApiError && Array.isArray(e.detail?.open) ? (e.detail.open as string[]) : [];
      const w = words(TABLERO_WORDS);
      toast.error(e instanceof ApiError && e.code === "INITIATIVE_CHILDREN_OPEN" ? w.cantClose(open) : e instanceof ApiError && e.code === "STALE_VERSION" ? w.stale : w.closeFailed);
      void client.invalidateQueries({ queryKey: ["company"] });
    },
  });
}

// PLA-I65: the card's calls, shared with the ficha (ficha.tsx).
export const run = (slug: string, a: CardAct, acts: CorrienteActs) => {
  if (a.kind === "primero") return acts.pickNext(slug, a.key);
  if (a.kind === "quitar") return acts.cancelOrder(slug, a.key);
  if (a.kind === "detener") return acts.stopRun(a.runId);
  return acts.decisions.decide(a.decision, { action: a.action }, "aceptar");
};
export const busyOf = (a: CardAct, acts: CorrienteActs) =>
  a.kind === "primero" ? acts.busy === `next-${a.key}` : a.kind === "quitar" ? acts.busy === `cancel-${a.key}` : a.kind === "detener" ? acts.busy === `stop-${a.runId}` : acts.decisions.busy?.id === a.decision.id;

export const RESULT_WORD = (v: string) => {
  const w = words(TABLERO_WORDS);
  return (v === "pass" ? [w.pass, "ok"] : v === "fail" ? [w.fail, "bad"] : [w.warning, undefined]) as [string, "ok" | "bad" | undefined];
};
export function logLine(e: LogEntry): string {
  const w = words(TABLERO_WORDS);
  const p = e.payload ?? {};
  const s = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : null);
  if (s("note")) return s("note")!;
  // PLA-112 (guided test PLA-86, F-4): the owner's words for the status («Quitar» read «Pasó a Won't do»).
  if (s("to")) return w.movedTo(statusWord(s("to")!));
  if (s("status")) return w.movedTo(statusWord(s("status")!));
  if (s("cite")) return s("cite")!;
  return e.type.replace(/^task\./, "").replace(/_/g, " ");
}
export const dayOf = (iso: string) => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" }).format(new Date(iso)).toUpperCase().replace(".", "");

/** PLA-I64-7: what the board's card offered on a step (Hacer primero, Detener, Quitar, Aceptar), now in its view. */
export const PasoActs = ({ p, t, acts, decisions, noAccept = false }: { p: OrgProject; t: ProjectTicket; acts: CorrienteActs; decisions: Decision[]; noAccept?: boolean }) => {
  // PLA-209: where the delivery is opened beside it, it is accepted on its card (PLA-93), not here.
  const list = cardActs(t, { team: p.team, decisions, orders: p.orders, nextFirst: p.next_first }).filter((a) => !(noAccept && a.kind === "aceptar"));
  // PLA-62: a step that only sits in Backlog can be passed to Lista here too (the list's Quieto lever).
  const lista = t.status === "Backlog" && t.etapa.etapa === "despues" && !(t.etapa.reason ?? "").startsWith("Espera a");
  if (!list.length && !lista) return null;
  const w = words(TABLERO_WORDS);
  const go = (a: CardAct) =>
    a.kind === "primero" ? acts.pickNext(p.slug, a.key) : a.kind === "detener" ? acts.stopRun(a.runId) : a.kind === "quitar" ? acts.cancelOrder(p.slug, a.key) : acts.decisions.decide(a.decision, { action: a.action }, "paso-aceptar");
  const busy = (a: CardAct) => (a.kind === "aceptar" ? acts.decisions.busy?.id === a.decision.id : acts.busy === actBusyKey(a) || acts.busy === `stop-${a.kind === "detener" ? a.runId : ""}`);
  return (
    <div className="cor-acts" data-paso-acts={t.key}>
      {list.map((a) => (
        <Btn key={a.kind} kind={a.kind === "aceptar" ? "primary" : "secondary"} onClick={() => go(a)} disabled={busy(a)} aria-label={actAria(a, t.title)} data-control={`paso-${a.kind}`}>
          {actLabel(a)}
        </Btn>
      ))}
      {lista && (
        <Btn kind="secondary" onClick={() => acts.aLista(p.slug, t.key)} disabled={acts.busy === `lista-${t.key}`} aria-label={w.toListaAria(t.title)} data-control="paso-lista">
          {acts.busy === `lista-${t.key}` ? w.moving : w.toLista}
        </Btn>
      )}
    </div>
  );
};

/** PLA-157 (b): «Reabrir» on a closed step. The lifecycle's reopen is the owner's and needs a reason; it goes back to In review. */
export const Reabrir = ({ slug, k, version, hasMuestra }: { slug: string; k: string; version: number; hasMuestra: boolean }) => {
  const client = useQueryClient();
  const w = words(TABLERO_WORDS);
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: (patch: { status: string; reason: string; version: number }) => api.patchTask(slug, k, patch),
    onSuccess: () => {
      toast(hasMuestra ? w.reopened : w.reopenedRedo);
      setReason("");
    },
    onError: (e) => toast.error((e instanceof ApiError && words(TASK_PATCH_WORDS).refused[e.code]) || w.reopenFailed),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["company"] });
      void client.invalidateQueries({ queryKey: ["task", slug] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const patch = reopenPatch(reason, version, hasMuestra);
    if (patch) m.mutate(patch);
  };
  return (
    <section className="cor-trabajo" aria-label={w.reopenLabel} data-reabrir={k}>
      <form className="cor-say" onSubmit={submit}>
        <Label as="p">{w.reopenLabel}</Label>
        <span className="cor-ajuste-row">
          <input className="cor-input" value={reason} maxLength={1000} required aria-label={w.reopenPlaceholder} placeholder={w.reopenPlaceholder} onChange={(e) => setReason(e.target.value)} />
          <Btn kind="secondary" type="submit" disabled={!reason.trim() || m.isPending} data-control="paso-reabrir">
            {m.isPending ? w.reopening : w.reopen}
          </Btn>
        </span>
        <span className="cor-cap">{hasMuestra ? w.reopenHint : w.reopenRedoHint}</span>
      </form>
    </section>
  );
};
