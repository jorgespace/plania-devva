// PLA-I74-6: «Revisar proyecto». Redesign (canvas Equipo y Máquinas, boards MaqRevision and MaqRevisionCorriendo):
// no longer a strip above the machines but a chip of Máquinas' summary («Revisión: todo bien hace 2 h») that opens
// its drawer: the pill, the button, the eight steps (name, how it went, time) and, on a step, what it found and the
// last lines it printed. Rules and words in lib/revision.ts. useRevision also feeds the warning next to «Constrúyelo».
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { REVISION_UI, chipOf, firstOpen, stepLines, type RevisionRead, type StepId } from "@/lib/revision";
import { B, Cajon, Dot, type Tone } from "./maquinas-partes";

export const revisionKey = (slug: string) => ["revision", slug] as const;

export const useRevision = (slug: string) =>
  useQuery<RevisionRead>({
    queryKey: revisionKey(slug),
    queryFn: () => api.revision(slug).then((x) => x.revision),
    refetchInterval: (q) => (q.state.data?.running ? 3000 : 60_000),
    retry: 0,
  });

const toneOf = (t: string): Tone => (t === "ok" ? "ok" : t === "bad" ? "bad" : t === "warn" ? "warn" : t === "live" ? "live" : "idle");

/** The summary chip. */
export const RevisionChip = ({ r, open, onOpen }: { r: RevisionRead | undefined; open: boolean; onOpen: () => void }) => {
  if (!r) return null;
  const c = chipOf(r, Date.now());
  return (
    <button type="button" className={`mq-chip ${toneOf(c.tone)} ${open ? "on" : ""}`} aria-expanded={open} onClick={onOpen} data-control="chip-revision" data-revision={c.tone}>
      <Dot tone={toneOf(c.tone)} />
      {c.text}
    </button>
  );
};

/** The drawer. */
export const RevisionCajon = ({ slug, r, onClose }: { slug: string; r: RevisionRead; onClose: () => void }) => {
  const w = words(REVISION_UI);
  const client = useQueryClient();
  const [open, setOpen] = useState<StepId | null | undefined>(undefined);
  const start = useMutation({
    mutationFn: () => api.revisar(slug),
    onSuccess: (x) => {
      client.setQueryData(revisionKey(slug), x.revision);
      toast(x.started ? w.started : w.already);
    },
  });
  const c = chipOf(r, Date.now());
  const last = r.last;
  const shown = r.running ? null : open === undefined ? firstOpen(last) : open;
  const lines = stepLines(r);
  return (
    <Cajon title={w.title} pill={[toneOf(c.tone), c.pill]} sub={r.running ? w.subRunning : w.sub} onClose={onClose} data-drawer="shared:revision" data-revision={c.tone}>
      <span className="mq-acts">
        <B kind={!r.running && !(last && last.ok) ? "primary" : "secondary"} disabled={!r.available || !!r.running || start.isPending} onClick={() => start.mutate()} data-control="revisar">
          {w.button}
        </B>
      </span>
      {!last && !r.running && r.available && <p className="mq-note">{w.never}</p>}
      {lines.length > 0 && (
        <ol className="mq-steps">
          {lines.map((l) => {
            const on = shown === l.id;
            const can = !!l.step && (!!l.step.detalle || !!l.step.tail || (l.id === "arranque" && !!last?.cold_start_ms));
            return (
              <li key={l.id} className={`mq-step ${l.tone}`} data-paso={l.id} data-estado={l.step?.estado ?? l.tone}>
                <button type="button" className="mq-stepb" aria-expanded={can ? on : undefined} disabled={!can} onClick={() => setOpen(on ? null : l.id)}>
                  <Dot tone={l.tone} />
                  <b>{l.name}</b>
                  <span className="mq-stepw">{l.word}</span>
                  <span className="mq-stept">{l.time}</span>
                </button>
                {on && l.step && (
                  <div className="mq-stepd" data-detalle={l.id}>
                    <p>{l.step.detalle ?? w.noDetail}</p>
                    {l.id === "arranque" && l.step.estado === "ok" && last?.cold_start_ms ? <p>{w.coldStart(Math.round(last.cold_start_ms / 1000))}</p> : null}
                    {l.step.tail && <pre className="mq-log">{l.step.tail}</pre>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {r.running && <p className="mq-note">{w.started}</p>}
    </Cajon>
  );
};
