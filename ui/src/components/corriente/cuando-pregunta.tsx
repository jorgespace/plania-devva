// PLA-I86-10 (I86-2 «Cuándo me pregunta», mockup pass 1): the owner's asking level per kind of work, in Ajustes,
// across both columns between «Planes» and «Cómo arranca la app». Each free kind is a channel from the team to the
// app with amber diamonds where a delivery stops for the owner; the fixed kinds are padlocked chips; expert mode opens
// the same setting as text beside them. Words and pure shaping: @/lib/cuando-pregunta.
// Server: src/api/asking.ts. Every write is the owner's click (cookie only); nothing here changes a level by itself.
// Ajustes redesign (canvas boards AjPregunta, AjPreguntaExperto, AjPreguntaTodo): a section of the rail; each channel is
// drawn as the canvas draws it (the team, the line, a diamond where a delivery stops for the owner, the app) and a dot
// still walks it, waiting at each diamond; with reduced motion it stays still (ajustes-nuevo.css).
import { useEffect, useRef, useState } from "react";
import { Link, type To } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { ajustesWords } from "@/lib/ajustes";
import { words } from "@/lib/i18n";
import { LOCALE } from "@/lib/locale";
import {
  CUANDO_WORDS,
  FREE_KINDS,
  PRESETS,
  stopsOf,
  kindRows,
  parseExpert,
  presetLevel,
  presetOf,
  type AskLevel,
  type AskingRead,
  type KindRead,
  type PresetId,
  type WorkKind,
} from "@/lib/cuando-pregunta";
import { AjSwitch } from "./ajustes";
import { PARTS } from "@/lib/corriente-parts-words";

const LOCK = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

// ---- The channel: the team, three stretches of line with a diamond where a delivery stops for the owner (after each
// stretch when it always asks, after the last one when it asks at the end), and the app. A dot walks it and waits at
// each diamond (the animation is CSS, by level).
const Canal = ({ kind, level }: { kind: WorkKind; level: AskLevel }) => {
  const stops = stopsOf(level).length;
  return (
    <div className="aj-ch" aria-hidden="true" data-ch={kind} data-nivel={level}>
      <span className="team" />
      {[0, 1, 2].map((i) => (
        <span key={i} className="tramo">
          <span className="seg" />
          {(stops === 3 || (stops === 1 && i === 2)) && <span className="stop" />}
        </span>
      ))}
      <span className="seg gris" />
      <span className="app" />
      <i className="pt" style={{ animationDelay: `${-((kind.length * 0.37) % 1) * 6}s` }} />
    </div>
  );
};

// ---- «ver costo»: known tokens per accepted change, by layer, behind a click.
const Costo = ({ k, label, onClose }: { k: KindRead; label: string; onClose: () => void }) => {
  const w = words(CUANDO_WORDS);
  const row = kindRows({ kinds: [k] } as AskingRead)[0]!;
  const known = Object.values(k.price.per_accepted).filter((x): x is number => x !== null);
  const total = known.length ? w.tokens(new Intl.NumberFormat(LOCALE).format(known.reduce((a, b) => a + b, 0))) : w.noPrice;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest(`[data-cost="${k.kind}"]`)) onClose();
    };
    // Escape closes the popover only: caught first so the project door under it stays open.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      onClose();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [k.kind, onClose]);
  return (
    <div ref={ref} className="aj-pop" role="dialog" aria-label={w.costLabel} data-pop={k.kind}>
      <span className="aj-label">{w.costTitle(label)}</span>
      {row.layers.map((l) => (
        <span key={l.layer} className="aj-pop-l">
          <span>{l.label}</span>
          <span className="v">{l.value}</span>
        </span>
      ))}
      <span className="aj-pop-l tot">
        <span>{w.total}</span>
        <span>{total}</span>
      </span>
      {row.unknown && <p className="aj-cap">{row.unknown}</p>}
    </div>
  );
};

const Carril = ({ k, onLevel, pending }: { k: KindRead; onLevel: (kind: WorkKind, level: AskLevel) => void; pending: boolean }) => {
  const w = words(CUANDO_WORDS);
  const [cost, setCost] = useState(false);
  const label = w.kinds[k.kind];
  const offer = k.offer && !k.fixed ? k.offer : null;
  const full = k.streak >= k.needed;
  const help = offer ? null : w.levelHelp[k.level];
  return (
    <li className="aj-lane" data-kind={k.kind}>
      <div className="aj-lane-row">
        <div className="aj-lane-k">
          <span className="t">{label}</span>
          <span className="s">{w.subs[k.kind]}</span>
          <span className={`aj-beads${full ? " full" : ""}`} role="img" aria-label={w.streak(Math.min(k.streak, k.needed), k.needed)}>
            {Array.from({ length: k.needed }, (_, i) => (
              <i key={i} className={i < k.streak ? "on" : ""} aria-hidden />
            ))}
            <span>
              {Math.min(k.streak, k.needed)}/{k.needed}
            </span>
          </span>
        </div>
        <Canal kind={k.kind} level={k.level} />
        <div className="aj-pills" role="radiogroup" aria-label={w.radioLabel(label)}>
          {k.choices.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              className="aj-pill big"
              aria-checked={k.stored === l}
              title={w.levelHelp[l]}
              data-k={k.kind}
              data-l={l}
              disabled={pending}
              onClick={() => {
                if (k.stored !== l) onLevel(k.kind, l);
              }}
            >
              {w.levels[l]}
            </button>
          ))}
        </div>
        <span className="aj-cost-w">
          <button type="button" className="aj-cost" data-cost={k.kind} aria-expanded={cost} onClick={() => setCost((c) => !c)}>
            {w.seeCost}
          </button>
          {cost && <Costo k={k} label={label} onClose={() => setCost(false)} />}
        </span>
      </div>
      {offer ? (
        <div className="aj-offer">
          <span>{w.offer(label, w.levels[offer], k.streak)}</span>
          <button type="button" className="aj-btn amber" data-offer={k.kind} disabled={pending} onClick={() => onLevel(k.kind, offer)}>
            {w.accept(w.levels[offer])}
          </button>
        </div>
      ) : (
        <p className="aj-cap">{help}</p>
      )}
    </li>
  );
};

const Experto = ({ read, onSave }: { read: AskingRead; onSave: (levels: Record<string, AskLevel>) => Promise<void> }) => {
  const w = words(CUANDO_WORDS);
  const stored = Object.fromEntries(read.kinds.map((k) => [k.kind, k.stored]));
  const [text, setText] = useState(() => JSON.stringify({ asking: { levels: stored } }, null, 2));
  const [msg, setMsg] = useState<{ text: string; bad: boolean }>({ text: w.codeSynced, bad: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <aside className="aj-experto-side" aria-label={w.expert}>
      <div className="aj-experto-h">
        <h3 className="aj-h3">{w.expert}</h3>
        <code>settings.asking</code>
      </div>
      <p className="aj-cap">{w.expertSub}</p>
      <textarea
        className="aj-input mono area"
        rows={10}
        spellCheck={false}
        aria-label={w.expertAria}
        value={text}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          const out = parseExpert(v);
          clearTimeout(timer.current);
          if (!out.ok) return setMsg({ text: out.why, bad: true });
          // The text saves by itself a moment after typing stops: no button.
          timer.current = setTimeout(() => {
            onSave(out.levels)
              .then(() => setMsg({ text: w.codeSaved, bad: false }))
              .catch(() => setMsg({ text: w.saveFailed, bad: true }));
          }, 600);
        }}
      />
      <p className={`aj-estado${msg.bad ? " bad" : ""}`} role="status">
        <i aria-hidden />
        {msg.text}
      </p>
      <div className="aj-facts">
        <span>
          {w.factOffer} <b>{w.factOfferValue(read.offer_after)}</b>
        </span>
        <span>
          {w.factFixed}: <code>{read.fixed.join(", ")}</code>
        </span>
      </div>
    </aside>
  );
};

export const CuandoPregunta = ({ slug, title, avanzadoTo }: { slug: string; title: string; avanzadoTo?: To }) => {
  const w = words(CUANDO_WORDS);
  const client = useQueryClient();
  const q = useQuery({ queryKey: ["asking", slug], queryFn: () => api.asking(slug) });
  const [expert, setExpert] = useState(false);
  const save = useMutation({
    // Several kinds at once (a preset, expert mode): one PUT per kind that changes, in order.
    mutationFn: async (levels: Partial<Record<WorkKind, AskLevel>>) => {
      let out: AskingRead | null = null;
      for (const [kind, level] of Object.entries(levels)) out = await api.setAskLevel(slug, kind, level!);
      return out;
    },
    onSuccess: (out) => {
      if (out) client.setQueryData(["asking", slug], out);
      void client.invalidateQueries({ queryKey: ["ajustes", slug] });
    },
  });
  const read = q.data;
  const S = ajustesWords().secciones.pregunta;
  if (q.isError && !read)
    return (
      <section className="aj-card" aria-labelledby="ajustes-pregunta-h" id="ajustes-pregunta" data-ajustes="pregunta">
        <h2 id="ajustes-pregunta-h" className="aj-h2">
          {S.titulo}
        </h2>
        <div role="alert" data-error={w.readWhat}>
          <p className="aj-p">{words(PARTS).readError(w.readWhat)}</p>
          <div className="aj-acts">
            <button type="button" className="aj-btn sec" onClick={() => void q.refetch()}>
              {words(PARTS).retry}
            </button>
          </div>
        </div>
      </section>
    );
  const changed = (levels: Partial<Record<WorkKind, AskLevel>>) =>
    Object.fromEntries(Object.entries(levels).filter(([k, l]) => read?.kinds.find((x) => x.kind === k)?.stored !== l)) as Partial<Record<WorkKind, AskLevel>>;
  const apply = (levels: Partial<Record<WorkKind, AskLevel>>, note?: string) => {
    const diff = changed(levels);
    if (!Object.keys(diff).length) return;
    save.mutate(diff, { onSuccess: () => void toast(note ?? ajustesWords().guardado), onError: () => void toast(w.saveFailed) });
  };
  const stored = Object.fromEntries((read?.kinds ?? []).map((k) => [k.kind, k.stored])) as Partial<Record<WorkKind, AskLevel>>;
  const preset = presetOf(stored);
  const free = (read?.kinds ?? []).filter((k) => !k.fixed);
  const fixed = (read?.kinds ?? []).filter((k) => k.fixed);
  return (
    <section className="aj-card" aria-labelledby="ajustes-pregunta-h" id="ajustes-pregunta" data-ajustes="pregunta">
      <div className="aj-card-head">
        <div className="aj-card-tx">
          <h2 id="ajustes-pregunta-h" className="aj-h2">
            {S.titulo}
          </h2>
          <p className="aj-lead">{S.texto}</p>
        </div>
        <div className="aj-cp-ctl">
          <span className="aj-cp-presets">
            <span className="aj-label">{w.presetsLabel}</span>
            <span className="aj-pills" role="radiogroup" aria-label={w.presetsLabel}>
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  className="aj-pill"
                  aria-checked={preset === p.id}
                  data-preset={p.id}
                  disabled={!read || save.isPending}
                  onClick={() => {
                    apply(Object.fromEntries(FREE_KINDS.map((k) => [k, presetLevel(p.id as PresetId, k)])));
                  }}
                >
                  {w.presets[p.id]}
                </button>
              ))}
            </span>
          </span>
          <AjSwitch on={expert} label={w.expert} onChange={setExpert} data-expert />
        </div>
      </div>
      {!read ? (
        <div className="aj-skel" style={{ height: 420 }} role="status" aria-busy="true" />
      ) : (
        <>
          <div className="aj-cp-cap" aria-hidden="true">
            <span className="aj-label k">{w.capKind}</span>
            <span className="f">
              <i className="dot" />
              {w.capFlow}
            </span>
            <span className="f">
              <i className="dia" />
              {w.capStopSolo}
            </span>
            <span className="sp" />
            <span className="aj-label">{w.capWhen}</span>
          </div>
          <div className="aj-cp-body">
            <div className="aj-cp-lanes">
              <ul className="aj-lanes">
                {free.map((k) => (
                  <Carril key={k.kind} k={k} pending={save.isPending} onLevel={(kind, level) => apply({ [kind]: level })} />
                ))}
              </ul>
              <div className="aj-lock">
                <span className="aj-lock-t">
                  {LOCK}
                  <b>{w.lockTitle}</b>
                  <span>{w.lockSub}</span>
                </span>
                {fixed.map((k) => (
                  <button key={k.kind} type="button" className="aj-chip" aria-disabled="true" data-fixed={k.kind} title={w.fixed} onClick={() => void toast(w.fixed)}>
                    {LOCK}
                    {w.kinds[k.kind]}
                  </button>
                ))}
              </div>
            </div>
            {expert && <Experto read={read} onSave={(levels) => save.mutateAsync(changed(levels)).then(() => undefined)} />}
          </div>
          <p className="aj-cap">
            {w.footBefore}
            {avanzadoTo ? (
              <Link className="aj-link" to={avanzadoTo} data-avanzado>
                {w.footLink}
              </Link>
            ) : (
              w.footLink
            )}
            {w.footAfter}
          </p>
        </>
      )}
    </section>
  );
};
