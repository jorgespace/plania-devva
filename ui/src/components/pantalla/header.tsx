// PLA-I3-17: the new screen's header, above each of its three places: «Parar todo» (asks once, then lists what it
// stopped), Reanudar while everything is stopped (Compañía's own company switch), the plan's use for the window and the
// week, and «Nada atascado» from the watchdog's last pass. Words and logic: @/lib/pantalla.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, screenApi, type ScreenRead, type StopAllResult } from "@/lib/api";
import { words } from "@/lib/i18n";
import { planLine, stoppedLine, watchLine } from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { Btn } from "@/components/corriente/parts";

export const SCREEN_QUERY = ["company", "screen"] as const;

// «revisado hace N s» moves every five seconds without a refetch.
const useNow = (ms = 5_000) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
};

export const ScreenHeader = ({ read }: { read: ScreenRead | undefined }) => {
  const w = words(PANTALLA_WORDS);
  const client = useQueryClient();
  const now = useNow();
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<StopAllResult | null>(null);
  const stop = useMutation({
    mutationFn: () => screenApi.stopAll(),
    onSuccess: (r) => {
      setResult(r);
      setAsking(false);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ["company"] }),
  });
  const resume = useMutation({
    mutationFn: () => api.setCompanyPaused(false),
    onSuccess: () => setResult(null),
    onSettled: () => void client.invalidateQueries({ queryKey: ["company"] }),
  });
  const plan = planLine(read?.plan);
  const watch = watchLine(read?.watch, now);
  const stopped = stoppedLine(read?.stopped);
  return (
    <section className={`cor-card pan-head ${stopped ? "pan-stopped" : ""}`} aria-label={w.navAria} data-screen-header>
      <div className="pan-head-row">
        <div className="pan-head-lines">
          <span className={`pan-line ${plan.tone}`} data-plan-line>
            {plan.text}
          </span>
          <span className={`pan-line ${watch.stuck ? "warn" : "muted"}`} data-watch-line>
            {watch.text}
            {watch.detail ? ` · ${watch.detail}` : ""}
          </span>
        </div>
        {stopped ? (
          <Btn kind="secondary" small onClick={() => resume.mutate()} disabled={resume.isPending} data-control="reanudar">
            {resume.isPending ? w.resuming : w.resume}
          </Btn>
        ) : (
          !asking && (
            <Btn kind="danger" small onClick={() => setAsking(true)} data-control="parar-todo">
              {w.stop}
            </Btn>
          )
        )}
      </div>
      {asking && !stopped && (
        <div className="pan-confirm" role="alertdialog" aria-label={w.stopAsk}>
          <p className="cor-text">
            <b>{w.stopAsk}</b> {w.stopWhy}
          </p>
          <div className="pan-confirm-acts">
            <Btn kind="danger" onClick={() => stop.mutate()} disabled={stop.isPending} data-control="parar-todo-si">
              {stop.isPending ? w.stopping : w.stopYes}
            </Btn>
            <Btn kind="quiet" onClick={() => setAsking(false)} disabled={stop.isPending}>
              {w.stopNo}
            </Btn>
          </div>
          {stop.isError && <p className="pan-bad">{w.stopFailed}</p>}
        </div>
      )}
      {stopped && <p className="pan-line stop">{stopped}</p>}
      {result && (
        <ul className="pan-stop-list" aria-live="polite" data-stop-result>
          {result.lines.map((l) => (
            <li key={l} className="pan-line">
              {l}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
