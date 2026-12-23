// PLA-I80-1 (PLA-IDEA41): El mando, every action on an item from wherever it is seen. One menu, opened from a Todo
// row («⋯», right click or «.»), from the ficha («Acciones») and from each of its steps («⋯»). What it offers comes
// from lib/mando.ts; a disallowed action shows dimmed with its reason. Writes go through the screen's PATCH route
// (status, priority, reason, the version read when the menu opened), a request's Descartar and today's calls (Hacer
// primero, a note); each status change can be undone from its toast.
import { keepFocusIn } from "@/lib/foco";
import { createContext, Fragment, useContext, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Popover } from "radix-ui";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { MANDO_WORDS } from "@/lib/mando-words";
import { kindsLine, menuBlock, PRIORITIES, actionsOf, bulkLine, bulkWhy, chipsOf, dateOk, firstStep, moveChoices, waitChoices, type Lugar, hasPriority, keyOf, postponeTo, reasonOk, reopenTo, stepsOf, type Action, type BulkAction, type BulkOutcome, type MandoItem, type MandoKind } from "@/lib/mando";
import type { TaskDetail } from "@/lib/types";
import type { CorrienteActs } from "./acts";
import { EnHoja } from "./ficha-mesa-contexto";
import { ArrowUp, ChevronDown, Clock, Link2, MessageSquarePlus, Pause, PenLine, RotateCcw, Trash2, CalendarDays, FolderInput } from "lucide-react";

/** The look of the menu where it opens: Todo's redesign («td-pop», todo-night.css) draws it with icons, thin lines
 *  between its blocks and no head. Null: the menu as it was. */
export const MandoLook = createContext<string | null>(null);

const ICON: Record<string, typeof Clock> = { first: ArrowUp, postpone: Clock, wait: Pause, note: MessageSquarePlus, edit: PenLine, date: CalendarDays, move: FolderInput, copy: Link2, discard: Trash2, reopen: RotateCcw };

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

type View = "menu" | "discard" | "reopen" | "block" | "note" | "edit" | "date" | "wait" | "move";
/** One item's change, as Deshacer needs it: the status it left (and its Blocked note), the priority it had, or the
 *  fields it had (PLA-I80-3: title, summary, date, the tasks it waited for). */
type Fields = { title?: string; summary?: string; due_on?: string | null; blocked_by?: string[] };
type Move = { key: string; from?: string; note?: string | null; priority?: string; fields?: Fields };

const say = () => words(MANDO_WORDS);
const refusal = (e: unknown) => {
  const w = say();
  if (e instanceof ApiError) return w.refused[e.code] ?? (typeof e.detail?.hint === "string" && e.status === 409 ? e.detail.hint : w.failed);
  return w.failed;
};

const kindOf = (t: Pick<TaskDetail, "kind">): MandoKind => (t.kind === "initiative" ? "initiative" : t.kind === "idea" ? "idea" : "ticket");

const toItem = (t: TaskDetail, kids: TaskDetail[]): MandoItem => ({
  key: t.key,
  kind: kindOf(t),
  title: t.title,
  status: t.status,
  priority: t.priority,
  version: t.version,
  blocked_note: t.blocked_note,
  summary: t.summary,
  due_on: (t as TaskDetail & { due_on?: string | null }).due_on ?? null,
  parent_key: t.parent_key,
  waits: t.blocked_by.flatMap((b) => (b.type === "task" ? [b.task] : [])),
  promoted_to: t.promoted_to ?? null,
  ...(t.kind === "initiative" ? { children: kids.map((x) => ({ key: x.key, status: x.status, open_checks: x.checks.filter((c) => !c.done && !c.waived).length })) } : {}),
});

/** One item read fresh, with an initiative's steps (the bulk bar reads each chosen item right before it writes). */
const readItem = async (slug: string, key: string): Promise<MandoItem> => {
  const t = await api.task(slug, key);
  const kids = t.kind === "initiative" ? await Promise.all(t.child_keys.map((ck) => api.task(slug, ck))) : [];
  return toItem(t, kids);
};

/** The writes. Each re-reads what it moves, so the version is always the one just read. */
export function useMandoWrites(slug: string, acts: CorrienteActs) {
  const client = useQueryClient();
  const refresh = () => {
    acts.refresh();
    void client.invalidateQueries({ queryKey: ["project", slug] });
  };
  const patch = async (key: string, body: { status?: string; priority?: string; note?: string; reason?: string } & Fields) => {
    const t = await api.task(slug, key);
    return api.patchTask(slug, key, { ...body, version: t.version });
  };
  // Undo puts every moved item back, the parent first, each with the undo reason when it leaves or enters a close.
  const undo = (said: string, moves: Move[]) => {
    const w = say();
    void (async () => {
      // Each item is put back on its own: one refusal (a check reopened meanwhile) does not keep the others closed.
      const left: string[] = [];
      let why: unknown = null;
      for (const m of moves)
        await patch(m.key, { ...m.fields, ...(m.from !== undefined ? { status: m.from } : {}), ...(m.priority ? { priority: m.priority } : {}), ...(m.from !== undefined ? { reason: w.undoReason } : {}), ...(m.from === "Blocked" && m.note ? { note: m.note } : {}) }).catch((e: unknown) => {
          left.push(m.key);
          why ??= e;
        });
      if (left.length) toast.error(w.undoPartial(left.join(", "), refusal(why)));
      else toast(said);
      refresh();
    })();
  };
  // PLA-I118-4: a notice names the item by its title, never its key (words for the screen carry no keys).
  const named = (it: { key: string; title?: string | null }) => (it.title?.trim() ? say().named(it.title.trim()) : it.key);
  let label = "";
  const done = (said: string, moves: Move[] | null, undone = say().undone(label || (moves?.[0]?.key ?? ""))) => {
    if (moves?.length) toast(said, { duration: 10_000, action: { label: say().undo, onClick: () => undo(undone, moves) } });
    else toast(said);
    refresh();
  };
  // An item's discard, as moves (the item first, then each step it closed), or a throw with nothing left moved.
  const discardMoves = async (item: MandoItem, reason: string): Promise<Move[]> => {
    const moves: Move[] = [{ key: item.key, from: item.status }];
    if (item.kind === "idea") {
      await api.pedidoAct(slug, item.key, "descartar", reason);
      return moves;
    }
    // An initiative closes only once each step is closed. Work on main closes as Done first (the step most likely
    // to be refused), then the open steps are discarded, then the initiative. A refusal puts back what moved.
    const steps = stepsOf(item);
    const from = new Map((item.children ?? []).map((c) => [c.key, c.status]));
    const moved: Move[] = [];
    try {
      for (const k of steps.done) {
        await patch(k, { status: "Done" });
        moved.push({ key: k, from: from.get(k)! });
      }
      for (const k of steps.discard) {
        await patch(k, { status: "Won't do", reason });
        moved.push({ key: k, from: from.get(k)! });
      }
      await patch(item.key, { status: "Won't do", reason });
    } catch (e) {
      for (const m of [...moved].reverse()) await patch(m.key, { status: m.from, reason: say().undoReason }).catch(() => undefined);
      throw e;
    }
    return [...moves, ...moved];
  };
  return {
    refresh,
    async status(item: MandoItem, to: string, note?: string) {
      await api.patchTask(slug, item.key, { status: to, version: item.version, ...(note ? { note } : {}) });
      done(say().moved((label = named(item)), say().status[to] ?? to), [{ key: item.key, from: item.status, note: item.blocked_note }]);
    },
    async priority(item: MandoItem, p: string) {
      await api.patchTask(slug, item.key, { priority: p, version: item.version });
      done(say().priorityTo((label = named(item)), p), null);
    },
    async discard(item: MandoItem, reason: string) {
      const moves = await discardMoves(item, reason);
      done(say().discarded((label = named(item)), moves.length - 1), moves);
    },
    // PLA-I80-3: the four editing actions. Each but the move can be undone from its toast (the move re-keys the step;
    // moving it back is another move).
    async edit(item: MandoItem, title: string, summary: string) {
      await api.patchTask(slug, item.key, { title, summary, version: item.version });
      done(say().renamed((label = named(item))), [{ key: item.key, fields: { title: item.title, summary: item.summary ?? "" } }]);
    },
    async date(item: MandoItem, due: string | null) {
      await api.patchTask(slug, item.key, { due_on: due, version: item.version });
      done(due ? say().dated((label = named(item)), due) : say().undated((label = named(item))), [{ key: item.key, fields: { due_on: item.due_on ?? null } }]);
    },
    async wait(item: MandoItem, keys: string[]) {
      await api.patchTask(slug, item.key, { blocked_by: keys, version: item.version });
      done(say().waits((label = named(item)), keys.length), [{ key: item.key, fields: { blocked_by: item.waits ?? [] } }]);
    },
    async move(item: MandoItem, parent: string) {
      const r = await api.patchTask(slug, item.key, { parent_key: parent, version: item.version });
      done(say().moved2((label = named(item)), r.key), null);
    },
    async reopen(item: MandoItem, reason: string) {
      await api.patchTask(slug, item.key, { status: reopenTo(item.kind), reason, version: item.version });
      done(say().reopened((label = named(item))), null);
    },
    /** PLA-I80-2: one action over many items. Each is read fresh and checked against the registry first; what did not
     *  change comes back with its reason (the registry's or the server's), and one Deshacer restores all that did. */
    async bulk(keys: string[], action: BulkAction, arg: string): Promise<BulkOutcome> {
      const out: BulkOutcome = { changed: [], failed: [] };
      const moves: Move[] = [];
      let steps = 0;
      for (const key of keys) {
        try {
          const item = await readItem(slug, key);
          const why = bulkWhy(item, action);
          if (why) {
            out.failed.push({ key, why });
            continue;
          }
          if (action === "discard") {
            const m = await discardMoves(item, arg);
            steps += m.length - 1;
            moves.push(...m);
          } else if (action === "postpone") {
            await api.patchTask(slug, key, { status: postponeTo(item.kind), version: item.version });
            moves.push({ key, from: item.status });
          } else {
            if (item.priority === arg) {
              out.changed.push(key);
              continue;
            }
            await api.patchTask(slug, key, { priority: arg, version: item.version });
            moves.push({ key, priority: item.priority ?? undefined });
          }
          out.changed.push(key);
        } catch (e) {
          out.failed.push({ key, why: refusal(e) });
        }
      }
      if (out.changed.length) done(bulkLine(action, out, steps), moves.length ? moves : null, say().undoneMany(out.changed.length));
      else refresh();
      return out;
    },
  };
}

/** The item as the menu needs it, read when the menu opens (an initiative's steps too). */
function useItem(slug: string, k: string, open: boolean): { item: MandoItem | null; error: boolean; retry?: () => void } {
  const q = useQuery({ queryKey: ["task", slug, k], queryFn: () => api.task(slug, k), enabled: open, staleTime: 0 });
  const t = q.data;
  const kids = useQueries({
    queries: (open && t?.kind === "initiative" ? t.child_keys : []).map((ck) => ({ queryKey: ["task", slug, ck], queryFn: () => api.task(slug, ck), staleTime: 0 })),
  });
  // PLA-I106-6: a failed read can be tried again from the menu itself.
  if (q.isError || kids.some((x) => x.isError)) return { item: null, error: true, retry: () => (void q.refetch(), kids.forEach((x) => x.isError && void x.refetch())) };
  if (!t || kids.some((x) => !x.data)) return { item: null, error: false };
  return { item: toItem(t, kids.map((x) => x.data!)), error: false };
}

/** A one-line reason form: the line, quick picks, then Volver and the action. */
const LineForm = ({ id, label, placeholder, picks, value, onChange, children, busy, submit, onBack, danger }: { id: string; label: string; placeholder: string; picks?: string[]; value: string; onChange: (v: string) => void; children?: ReactNode; busy: boolean; submit: string; onBack: () => void; danger?: boolean }) => {
  const w = say();
  return (
    <>
      <label htmlFor={id} className="cor-label">
        {label}
      </label>
      <input id={id} className="cor-mando-input" autoFocus value={value} maxLength={500} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-control="mando-motivo" />
      {picks && (
        <div className="cor-mando-picks">
          {picks.map((p) => (
            <button key={p} type="button" className="cor-mando-chip" onClick={() => onChange(p)} data-chosen={value === p || undefined} data-control="mando-motivo-rapido">
              {p}
            </button>
          ))}
        </div>
      )}
      {children}
      <div className="cor-mando-foot">
        <button type="button" className="cor-btn quiet small" onClick={onBack} data-control="mando-volver">
          {w.back}
        </button>
        <button type="submit" className={cls("cor-btn small", danger ? "danger" : "primary")} disabled={busy || !reasonOk(value)} data-control="mando-confirmar">
          {busy ? w.working : submit}
        </button>
      </div>
    </>
  );
};

/** PLA-I80-3: the four editing forms: title and summary, a date, what it waits for, the initiative it belongs to. */
const Campos = ({ slug, view, item, writes, onBack, onDone }: { slug: string; view: "edit" | "date" | "wait" | "move"; item: MandoItem; writes: ReturnType<typeof useMandoWrites>; onBack: () => void; onDone: () => void }) => {
  const w = say();
  const [title, setTitle] = useState(item.title);
  const [summary, setSummary] = useState(item.summary ?? "");
  const [due, setDue] = useState(item.due_on ?? "");
  const [waits, setWaits] = useState<string[]>(item.waits ?? []);
  const [pickWait, setPickWait] = useState("");
  const [parent, setParent] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ["project", slug], queryFn: () => api.project(slug), enabled: view === "wait" || view === "move", staleTime: 30_000 });
  const lugares: Lugar[] = (list.data?.tasks ?? []).map((t) => ({ key: t.key, kind: t.kind, title: t.title, status: t.status, parent_key: t.parent_key }));
  const titleOf = (k: string) => lugares.find((x) => x.key === k)?.title ?? "";
  const go = (fn: () => Promise<unknown>) => {
    setBusy(true);
    fn()
      .then(onDone)
      .catch((e: unknown) => {
        toast.error(refusal(e));
        writes.refresh();
      })
      .finally(() => setBusy(false));
  };
  const id = (x: string) => `mando-${x}-${item.key}`;
  const foot = (label: string, disabled: boolean, extra?: ReactNode) => (
    <div className="cor-mando-foot">
      {extra}
      <button type="button" className="cor-btn quiet small" onClick={onBack} data-control="mando-volver">
        {w.back}
      </button>
      <button type="submit" className="cor-btn small primary" disabled={busy || disabled} data-control="mando-confirmar">
        {busy ? w.working : label}
      </button>
    </div>
  );
  const needsList = (view === "wait" || view === "move") && !list.data;
  if (needsList)
    return (
      <p className={cls("cor-mando-pad", list.isError ? "cor-state bad" : "cor-muted")} role={list.isError ? "alert" : "status"} data-view={view}>
        {list.isError ? w.readFailed : w.readingList}
      </p>
    );
  if (view === "edit")
    return (
      <form className="cor-mando-body cor-mando-form" data-view="edit" onSubmit={(e) => (e.preventDefault(), title.trim() && go(() => writes.edit(item, title.trim(), summary.trim())))}>
        <b className="cor-mando-sub">{w.editTitle}</b>
        <label htmlFor={id("titulo")} className="cor-label">
          {w.titleLabel}
        </label>
        <input id={id("titulo")} className="cor-mando-input" autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-control="mando-titulo" />
        <label htmlFor={id("resumen")} className="cor-label">
          {w.summaryLabel}
        </label>
        <textarea id={id("resumen")} className="cor-mando-input area" rows={3} value={summary} maxLength={2000} onChange={(e) => setSummary(e.target.value)} data-control="mando-resumen" />
        {foot(w.save, !title.trim() || (title.trim() === item.title && summary.trim() === (item.summary ?? "").trim()))}
      </form>
    );
  if (view === "date")
    return (
      <form className="cor-mando-body cor-mando-form" data-view="date" onSubmit={(e) => (e.preventDefault(), dateOk(due) && go(() => writes.date(item, due)))}>
        <b className="cor-mando-sub">{w.dateTitle}</b>
        <label htmlFor={id("fecha")} className="cor-label">
          {w.dateLabel}
        </label>
        <input id={id("fecha")} type="date" className="cor-mando-input" autoFocus value={due} onChange={(e) => setDue(e.target.value)} data-control="mando-fecha" />
        {foot(
          w.save,
          !dateOk(due) || due === (item.due_on ?? ""),
          item.due_on ? (
            <button type="button" className="cor-btn quiet small" disabled={busy} onClick={() => go(() => writes.date(item, null))} data-control="mando-quitar-fecha">
              {w.dateClear}
            </button>
          ) : undefined,
        )}
      </form>
    );
  if (view === "wait") {
    const choices = waitChoices(lugares, { key: item.key, parent_key: item.parent_key ?? null }).filter((x) => !waits.includes(x.key));
    const same = waits.length === (item.waits ?? []).length && waits.every((k) => item.waits?.includes(k));
    return (
      <form className="cor-mando-body cor-mando-form" data-view="wait" onSubmit={(e) => (e.preventDefault(), !same && go(() => writes.wait(item, waits)))}>
        <b className="cor-mando-sub">{w.waitTitle}</b>
        <p className="cor-mando-line">{w.waitLine}</p>
        <span className="cor-label">{w.waitNow}</span>
        {waits.length ? (
          <ul className="cor-mando-waits">
            {waits.map((k) => (
              <li key={k}>
                <span className="cor-key">{k}</span>
                <span className="cor-mando-wait-t">{titleOf(k)}</span>
                <button type="button" className="cor-mando-x" aria-label={w.waitRemove(k)} onClick={() => setWaits(waits.filter((x) => x !== k))} data-control="mando-espera-quitar">
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <span className="cor-mando-hint">{w.waitNone}</span>
        )}
        <label htmlFor={id("espera")} className="cor-label">
          {w.waitAdd}
        </label>
        <div className="cor-mando-row">
          <select id={id("espera")} className="cor-mando-input" value={pickWait} onChange={(e) => setPickWait(e.target.value)} data-control="mando-espera-elegir">
            <option value="">{w.waitPick}</option>
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.key} · {c.title}
              </option>
            ))}
          </select>
          <button type="button" className="cor-btn secondary small" disabled={!pickWait} onClick={() => (setWaits([...waits, pickWait]), setPickWait(""))} data-control="mando-espera-agregar">
            {w.waitAdd}
          </button>
        </div>
        {foot(w.save, same)}
      </form>
    );
  }
  const choices = moveChoices(lugares, { parent_key: item.parent_key ?? null });
  return (
    <form className="cor-mando-body cor-mando-form" data-view="move" onSubmit={(e) => (e.preventDefault(), parent && go(() => writes.move(item, parent)))}>
      <b className="cor-mando-sub">{w.moveTitle}</b>
      <p className="cor-mando-line">{w.moveLine}</p>
      {choices.length ? (
        <>
          <label htmlFor={id("mover")} className="cor-label">
            {w.moveLabel}
          </label>
          <select id={id("mover")} className="cor-mando-input" autoFocus value={parent} onChange={(e) => setParent(e.target.value)} data-control="mando-mover-elegir">
            <option value="">{w.movePick}</option>
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.key} · {c.title}
              </option>
            ))}
          </select>
        </>
      ) : (
        <span className="cor-mando-hint">{w.moveNone}</span>
      )}
      {foot(w.move, !parent)}
    </form>
  );
};

export type MandoTrigger = "dots" | "label" | "head";
/** PLA-365: an action only the place that opens the menu knows (the ficha's Guardar on his own request). It shows in
 *  the list like the registry's, dimmed with its reason when not allowed. */
export type MandoExtra = { id: string; label: string; key: string; why: string | null; run: () => void };

/** The menu and its trigger. `href` is the item's address on this screen (Copiar enlace). */
export const Mando = ({ slug, k, title, href, acts, trigger = "dots", align = "end", extra = [], onNote, onDiscarded }: { slug: string; k: string; title: string; href: string; acts: CorrienteActs; trigger?: MandoTrigger; align?: "start" | "end"; /** PLA-365: actions this place adds. */ extra?: MandoExtra[]; /** PLA-365: Nota opens the caller's own note (the ficha's, with pictures) instead of the menu's line. */ onNote?: () => void; /** PLA-365: after a discard went through (the ficha closes). */ onDiscarded?: () => void }) => {
  // PLA-I117: opened from an idea's page, the menu wears that page's design.
  const hoja = useContext(EnHoja);
  const look = useContext(MandoLook);
  const w = say();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("menu");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const { item, error, retry } = useItem(slug, k, open);
  const writes = useMandoWrites(slug, acts);
  useEffect(() => {
    if (!open) {
      setView("menu");
      setText("");
    }
  }, [open]);
  // Back from a form, focus lands on the menu again (the button that had it is gone), so its keys keep working.
  const content = useRef<HTMLDivElement>(null);
  const was = useRef<View>("menu");
  useEffect(() => {
    if (view === "menu" && was.current !== "menu") content.current?.querySelector<HTMLElement>(".cor-mando-item:not([aria-disabled]), .cor-mando-chip")?.focus();
    was.current = view;
  }, [view]);

  const go = (fn: () => Promise<unknown>, close = true) => {
    setBusy(true);
    fn()
      .then(() => close && setOpen(false))
      .catch((e: unknown) => {
        toast.error(refusal(e));
        writes.refresh();
      })
      .finally(() => setBusy(false));
  };

  const doAction = (a: Action) => {
    if (!item || a.why || busy) return;
    switch (a.id) {
      case "first": {
        const step = item.kind === "initiative" ? firstStep(item) : item.key;
        if (step) acts.pickNext(slug, step);
        return setOpen(false);
      }
      case "postpone":
        return go(() => writes.status(item, postponeTo(item.kind)));
      case "note":
        if (onNote) {
          setOpen(false);
          return onNote();
        }
        return setView("note");
      case "edit":
      case "date":
      case "wait":
      case "move":
        return setView(a.id);
      case "copy":
        return void navigator.clipboard.writeText(new URL(href, window.location.origin).href).then(
          () => toast(w.copied),
          () => toast.error(w.copyFailed),
        ).finally(() => setOpen(false));
      case "discard":
        return setView("discard");
      case "reopen":
        return setView("reopen");
    }
  };

  const doExtra = (x: MandoExtra) => {
    if (x.why || busy) return;
    setOpen(false);
    x.run();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // PLA-I106-6: Tab stays inside the open menu (it cycles); Esc closes it and focus goes back to what opened it.
    if (keepFocusIn(content.current, e)) return;
    if (view !== "menu" || !item || e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
    if ((e.target as HTMLElement).closest("input, textarea")) return;
    const a = keyOf(item, e.key);
    const x = a ? null : extra.find((y) => y.key.toLowerCase() === e.key.toLowerCase());
    if (!a && !x) return;
    e.preventDefault();
    if (a) doAction(a);
    else if (x) doExtra(x);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!item || !reasonOk(text) || busy) return;
    const line = text.trim();
    if (view === "discard") go(() => writes.discard(item, line).then(() => onDiscarded?.()));
    else if (view === "reopen") go(() => writes.reopen(item, line));
    else if (view === "block") go(() => writes.status(item, "Blocked", line));
    else if (view === "note") {
      acts.note(slug, item.key, line);
      setOpen(false);
    }
  };

  const label = w.open(title);
  const steps = item ? stepsOf(item) : null;
  const chips = item ? chipsOf(item) : [];
  const actions = item ? actionsOf(item) : [];
  const last = (a: Action) => a.id === "discard" || a.id === "reopen";
  const row = (a: Action) => ({ id: a.id as string, label: a.label, key: a.key, why: a.why, danger: !!a.danger, go: () => doAction(a) });
  const rows = [...actions.filter((a) => !last(a)).map(row), ...extra.map((x) => ({ ...x, danger: false, go: () => doExtra(x) })), ...actions.filter(last).map(row)];
  const dimmedChips = [...new Set(chips.filter((c) => c.why).map((c) => c.why!))];
  // The night look always says where it stands («Mover a · Ahora: Activa», board TodoMando).
  const nowLabel = item && chips.length && (look || !chips.some((c) => c.on)) ? w.now(w.status[item.status] ?? item.status) : null;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        if (o) back.current = (document.activeElement as HTMLElement | null) ?? null;
        setOpen(o);
      }}
    >
      <Popover.Trigger asChild>
        {trigger === "head" ? (
          // PLA-365: the ficha head's trigger, the same size and style as its close button.
          <button type="button" className="fi-btn cor-mando-label" aria-label={label} data-mando-trigger={k} data-control="mando-abrir">
            <svg width="14" height="14" viewBox="0 0 18 18" fill="currentColor" aria-hidden>
              <circle cx="4" cy="9" r="1.6" />
              <circle cx="9" cy="9" r="1.6" />
              <circle cx="14" cy="9" r="1.6" />
            </svg>
            {w.actions}
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M3 4.5l3 3 3-3" />
            </svg>
          </button>
        ) : trigger === "label" ? (
          <button type="button" className="cor-btn small cor-mando-label" aria-label={label} data-mando-trigger={k} data-control="mando-abrir">
            {w.actions}
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M3 4.5l3 3 3-3" />
            </svg>
          </button>
        ) : (
          <button type="button" className="cor-mando-dots" aria-label={label} data-mando-trigger={k} data-control="mando-abrir">
            <svg width="16" height="16" viewBox="0 0 18 18" fill="currentColor" aria-hidden>
              <circle cx="4" cy="9" r="1.6" />
              <circle cx="9" cy="9" r="1.6" />
              <circle cx="14" cy="9" r="1.6" />
            </svg>
          </button>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={content}
          className={`cor-portal cor-mando${hoja ? " fh-pop" : ""}${look ? ` ${look}` : ""}`}
          align={align}
          side="bottom"
          sideOffset={6}
          // Todo redesign: in the night look the menu keeps clear of the floating Pedir at the foot (52 px at 24 px).
          collisionPadding={look ? { top: 160, right: 12, left: 12, bottom: 88 } : 12}
          aria-label={label}
          onKeyDown={onKeyDown}
          onCloseAutoFocus={(e) => {
            // Focus goes back where it was when the menu opened: the row for «.», the button for a click.
            const el = back.current;
            if (el && el.isConnected && el !== document.body) {
              e.preventDefault();
              el.focus();
            }
          }}
          data-mando={k}
        >
          <div className="cor-mando-head">
            <span className="cor-label">
              {item ? w.kind[item.kind] : ""} <span className="cor-key">{k}</span>
            </span>
            <b className="cor-mando-title">{item?.title ?? title}</b>
          </div>
          {error ? (
            <div className="cor-mando-pad cor-mando-fallo" role="alert">
              <span className="cor-state bad">{w.readFailedHere}</span>
              {retry && (
                <button type="button" className="cor-btn secondary small" onClick={retry} data-control="mando-reintentar">
                  {w.retry}
                </button>
              )}
            </div>
          ) : !item ? (
            <p className="cor-muted cor-mando-pad" role="status" aria-busy="true">
              {w.reading}
            </p>
          ) : view === "menu" ? (
            <div className="cor-mando-body" data-view="menu">
              {chips.length > 0 && (
                <div className="cor-mando-sec">
                  <span className="cor-label" id={`mando-mover-${k}`}>
                    {w.moveTo}
                    {nowLabel && <span className="cor-mando-now"> · {nowLabel}</span>}
                  </span>
                  <div className="cor-mando-picks" role="group" aria-labelledby={`mando-mover-${k}`}>
                    {chips.map((c) => (
                      <button
                        key={c.status}
                        type="button"
                        className="cor-mando-chip"
                        aria-pressed={c.on}
                        aria-disabled={!!c.why || undefined}
                        title={c.why ?? undefined}
                        disabled={busy}
                        onClick={() => {
                          if (c.on || c.why) return;
                          if (c.asks === "note") setView("block");
                          else go(() => writes.status(item, c.status));
                        }}
                        data-control={`mando-estado-${c.status.toLowerCase().replace(/[^a-z]+/g, "-")}`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                  {dimmedChips.map((x) => (
                    <span key={x} className="cor-mando-why">
                      {x}
                    </span>
                  ))}
                </div>
              )}
              {hasPriority(item) && (
                <div className="cor-mando-sec">
                  <span className="cor-label" id={`mando-prio-${k}`}>
                    {w.priority}
                  </span>
                  <div className="cor-mando-picks" role="group" aria-labelledby={`mando-prio-${k}`}>
                    {PRIORITIES.map((p) => (
                      <button key={p} type="button" className="cor-mando-chip mono" aria-pressed={p === item.priority} disabled={busy} onClick={() => p !== item.priority && go(() => writes.priority(item, p))} data-control={`mando-prioridad-${p}`}>
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="cor-mando-list">
                {/* PLA-365: this place's own actions sit before Descartar / Reabrir, which stay last. */}
                {rows.map((a, i) => {
                  const Ic = ICON[a.id];
                  const line = look && i > 0 && menuBlock(rows[i - 1]!.id) !== menuBlock(a.id);
                  return (
                    <Fragment key={a.id}>
                      {line && <span className="cor-mando-line-sep" aria-hidden />}
                      <button type="button" className={cls("cor-mando-item", a.danger && "danger")} aria-disabled={!!a.why || undefined} disabled={busy} onClick={a.go} aria-keyshortcuts={a.key} data-control={`mando-${a.id}`}>
                        {look && Ic && (
                          <span className="cor-mando-ic" aria-hidden>
                            <Ic size={15} />
                          </span>
                        )}
                        <span className="cor-mando-item-t">
                          {a.label}
                          {a.why && <span className="cor-mando-why">{a.why}</span>}
                        </span>
                        <kbd aria-hidden>{a.key}</kbd>
                      </button>
                    </Fragment>
                  );
                })}
              </div>
            </div>
          ) : view === "edit" || view === "date" || view === "wait" || view === "move" ? (
            <Campos slug={slug} view={view} item={item} writes={writes} onBack={() => setView("menu")} onDone={() => setOpen(false)} />
          ) : (
            <form className="cor-mando-body cor-mando-form" onSubmit={submit} data-view={view}>
              {view === "discard" && (
                <>
                  <b className="cor-mando-sub">{w.discardTitle(item.title?.trim() ? w.named(item.title.trim()) : item.key)}</b>
                  <p className="cor-mando-line">{w.discardLine[item.kind]}</p>
                  {steps && steps.discard.length + steps.done.length > 0 && (
                    <p className="cor-mando-line" data-mando-pasos={steps.discard.length + steps.done.length}>
                      {w.stepsMustGo(steps.discard.length + steps.done.length)}
                      {steps.done.length > 0 && ` ${w.landedClose(steps.done.length)}`}
                    </p>
                  )}
                  <LineForm id={`mando-why-${k}`} label={w.whyLabel} placeholder={w.whyPlaceholder} picks={w.discardPicks} value={text} onChange={setText} busy={busy} submit={w.discard} onBack={() => setView("menu")} danger />
                  <span className="cor-mando-hint">{w.undoHint}</span>
                </>
              )}
              {view === "reopen" && (
                <>
                  <b className="cor-mando-sub">{w.reopenTitle(item.title?.trim() ? w.named(item.title.trim()) : item.key)}</b>
                  <p className="cor-mando-line">{w.reopenLine(w.status[reopenTo(item.kind)] ?? reopenTo(item.kind))}</p>
                  <LineForm id={`mando-why-${k}`} label={w.whyLabel} placeholder={w.whyPlaceholder} picks={w.reopenPicks} value={text} onChange={setText} busy={busy} submit={w.reopen} onBack={() => setView("menu")} />
                </>
              )}
              {view === "block" && (
                <>
                  <b className="cor-mando-sub">{w.blockTitle(item.title?.trim() ? w.named(item.title.trim()) : item.key)}</b>
                  <LineForm id={`mando-why-${k}`} label={w.blockLabel} placeholder={w.blockPlaceholder} value={text} onChange={setText} busy={busy} submit={w.block} onBack={() => setView("menu")} />
                </>
              )}
              {view === "note" && (
                <>
                  <b className="cor-mando-sub">{w.noteTitle}</b>
                  <LineForm id={`mando-why-${k}`} label={w.noteLabel} placeholder={w.notePlaceholder} value={text} onChange={setText} busy={busy} submit={w.send} onBack={() => setView("menu")} />
                </>
              )}
            </form>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

/** PLA-I80-1: a row opens its menu with «.» (while it or something in it has focus) or a right click. */
export const mandoRowProps = (k: string | null, onToggle?: () => void) =>
  !k
    ? {}
    : {
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
          if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input:not([type=checkbox]), textarea, [contenteditable]")) return;
          // PLA-I80-2: «x» chooses the row (or unchooses it) for the bar.
          if (e.key === "x" && onToggle) {
            e.preventDefault();
            return onToggle();
          }
          if (e.key !== ".") return;
          const t = e.currentTarget.querySelector<HTMLButtonElement>(`[data-mando-trigger="${CSS.escape(k)}"]`);
          if (!t) return;
          e.preventDefault();
          // Radix opens on pointer or click; keep focus where it is so Esc brings it back here.
          t.click();
        },
        onContextMenu: (e: MouseEvent<HTMLElement>) => {
          if ((e.target as HTMLElement).closest("a[href^='http'], input, textarea")) return;
          const t = e.currentTarget.querySelector<HTMLButtonElement>(`[data-mando-trigger="${CSS.escape(k)}"]`);
          if (!t) return;
          e.preventDefault();
          t.click();
        },
      };

// ---- PLA-I80-2: several at once. The bar under the list while anything is chosen: Aplazar, Prioridad, Descartar…
// (one reason for all) and Quitar. What did not change stays chosen and is listed with its reason.
export type Elegido = { key: string; title: string; kind: MandoKind };

export const MandoBarra = ({ slug, acts, items, onClear, onLeft }: { slug: string; acts: CorrienteActs; items: Elegido[]; onClear: () => void; onLeft: (keys: string[]) => void }) => {
  const w = say();
  const writes = useMandoWrites(slug, acts);
  const [view, setView] = useState<"bar" | "discard">("bar");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<BulkOutcome["failed"]>([]);
  const n = items.length;
  const run = (action: BulkAction, arg = "") => {
    setBusy(true);
    setFailed([]);
    writes
      .bulk(
        items.map((i) => i.key),
        action,
        arg,
      )
      .then((o) => {
        setFailed(o.failed);
        setView("bar");
        setText("");
        onLeft(o.failed.map((f) => f.key));
      })
      .finally(() => setBusy(false));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reasonOk(text) && !busy) run("discard", text.trim());
  };
  if (!n && !failed.length) return null;
  const titleOf = (k: string) => items.find((i) => i.key === k)?.title ?? k;
  // Redesign (boards TodoElegidos*): the bar floats at the foot, a pill; what asks (Descartar) or reports (what did not
  // change) floats right above it, in the same place.
  return (
    <div className="td-barra-wrap" data-barra>
      {failed.length > 0 && (
        <div className="td-flota bad" role="alert" data-barra-fallo={failed.length}>
          <b className="td-flota-t">{w.failedTitle(failed.length)}</b>
          <ul className="td-flota-list">
            {failed.map((f) => (
              <li key={f.key}>
                <b>{titleOf(f.key)}</b> · {f.why}
              </li>
            ))}
          </ul>
          <span className="td-flota-hint">{w.failedHint}</span>
          <div>
            <button type="button" className="td-b sm" onClick={() => setFailed([])} data-control="barra-entendido">
              {w.dismiss}
            </button>
          </div>
        </div>
      )}
      {view === "discard" && n > 0 && !failed.length && (
        <form className="td-flota bad" onSubmit={submit} aria-label={w.bulkDiscardTitle(n)} data-barra-panel="discard">
          <b className="td-flota-t">{w.bulkDiscardTitle(n)}</b>
          <p className="td-flota-tx">
            <span className="td-flota-kinds">{kindsLine(items.map((i) => i.kind))}</span>
            {w.bulkLine}
          </p>
          <label htmlFor="barra-why" className="td-flota-l">
            {w.bulkWhyLabel(n)}
          </label>
          <input id="barra-why" className="td-input" autoFocus value={text} maxLength={500} placeholder={w.whyPlaceholder} onChange={(e) => setText(e.target.value)} data-control="mando-motivo" />
          <div className="td-picks">
            {w.discardPicks.map((x) => (
              <button key={x} type="button" className="td-chip" onClick={() => setText(x)} data-control="mando-motivo-rapido">
                {x}
              </button>
            ))}
          </div>
          <div className="td-flota-acts">
            <button type="submit" className="td-b danger sm" disabled={busy || !reasonOk(text)} data-control="mando-confirmar">
              {busy ? w.working : w.discard}
            </button>
            <button type="button" className="td-b quiet sm" onClick={() => setView("bar")} data-control="mando-volver">
              {w.back}
            </button>
          </div>
          <span className="td-flota-hint">{w.undoHint}</span>
        </form>
      )}
      {n > 0 && (
        <div className="td-barra" role="toolbar" aria-label={w.barLabel} data-elegidos={n}>
          <span className="td-barra-n" aria-live="polite">
            {w.chosen(n)}
          </span>
          <button type="button" className="td-b sm" disabled={busy} onClick={() => run("postpone")} data-control="barra-aplazar">
            <Clock size={16} aria-hidden />
            {busy ? w.working : w.bulkPostpone}
          </button>
          <Popover.Root>
            <Popover.Trigger asChild>
              <button type="button" className="td-b sm" disabled={busy} data-control="barra-prioridad">
                {w.bulkPriority}
                <ChevronDown size={14} aria-hidden />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content className="cor-portal cor-mando td-pop cor-barra-prio" side="top" sideOffset={8} aria-label={w.bulkPriority}>
                <div className="cor-mando-picks" role="group" aria-label={w.bulkPriority}>
                  {PRIORITIES.map((p) => (
                    <Popover.Close asChild key={p}>
                      <button type="button" className="cor-mando-chip mono" onClick={() => run("priority", p)} data-control={`barra-prioridad-${p}`}>
                        {p}
                      </button>
                    </Popover.Close>
                  ))}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <button type="button" className={cls("td-b danger sm", view === "discard" && "on")} aria-expanded={view === "discard"} disabled={busy} onClick={() => (setFailed([]), setView(view === "discard" ? "bar" : "discard"))} data-control="barra-descartar">
            <Trash2 size={16} aria-hidden />
            {w.bulkDiscard}
          </button>
          <span className="td-barra-sep" aria-hidden />
          <button type="button" className="td-b quiet sm" aria-label={w.clearAria} disabled={busy} onClick={() => (setView("bar"), setFailed([]), onClear())} data-control="barra-quitar">
            {w.clear}
          </button>
        </div>
      )}
    </div>
  );
};

/** PLA-I80-2: the checkbox at a row's left edge. Shift+click adds the range from the last one clicked. */
export const Elegir = ({ k, title, on, onPick }: { k: string; title: string; on: boolean; onPick: (range: boolean) => void }) => (
  <input
    type="checkbox"
    className="cor-elegir"
    checked={on}
    aria-label={say().pick(k, title)}
    // A checkbox's change rides on its click: shift is read from it (Space and a plain click are not a range).
    onChange={(e) => onPick((e.nativeEvent as globalThis.MouseEvent).shiftKey === true)}
    data-elegir={k}
  />
);
