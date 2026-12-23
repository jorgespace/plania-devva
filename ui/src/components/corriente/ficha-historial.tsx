// PLA-I94-5 (PLA-IDEA44, canvas pass 2): the initiative ficha's Historial. A switch «Lo que importa | Todo, con máquinas»
// (Resumen's «Lo último» opens it on «Todo» with props.hint.machines), then one row per thing that happened: its time,
// who (avatar and name), what, and a chip with its stop or step that opens that page. Rows: lib/ficha-historial.ts
// historialOf (the idea's trail and the initiative's activity).
// PLA-I106-3: a row's text wraps and is read whole, the list is as tall as its rows (the page scrolls) and the stage
// docs go by their Spanish names.
import { Enlazado } from "./ficha-texto";
import { useState } from "react";
import { words } from "@/lib/i18n";
import { FICHA_PASO_WORDS } from "@/lib/ficha-paso-words";
import { FICHA_RIEL_WORDS } from "@/lib/ficha-riel-words";
import { historialOf } from "@/lib/ficha-historial";
import type { FichaPageProps } from "./ficha-page";

export const HistorialPage = ({ d, riel, head, go, hint, fmt }: FichaPageProps) => {
  const w = words(FICHA_PASO_WORDS);
  const r = words(FICHA_RIEL_WORDS);
  const [machines, setMachines] = useState(!!hint.machines);
  const h = historialOf(d, riel, machines, fmt);
  return (
    <>
      {head(r.titles.historial, { eye: w.histEye(h.total, h.first) })}
      <div className="fh-bar">
        <div className="fh-seg" role="group" aria-label={w.filtro}>
          <button type="button" className={`fh-sb${!machines ? " on" : ""}`} aria-pressed={!machines} onClick={() => setMachines(false)} data-control="historial-importa">
            {w.importa}
          </button>
          <button type="button" className={`fh-sb${machines ? " on" : ""}`} aria-pressed={machines} onClick={() => setMachines(true)} data-control="historial-todo">
            {w.todo}
          </button>
        </div>
        {!machines && h.hidden > 0 && <span className="fh-hidden">{w.hidden(h.hidden)}</span>}
      </div>
      <div className="fh-card fh-list" data-historial={machines ? "todo" : "importa"} data-rows={h.rows.length}>
        {h.rows.length === 0 ? (
          <p className="fh-empty">{w.histEmpty}</p>
        ) : (
          <ol className="fh-rows">
            {h.rows.map((x) => (
              <li key={x.key} className={`fh-row${x.machine ? " machine" : ""}`} data-machine={x.machine ? "" : undefined}>
                <time className="fh-time" dateTime={x.at}>
                  {x.time}
                </time>
                <b className={`fh-av ${x.person.cls}`} aria-hidden>
                  {x.person.ini}
                </b>
                <span className="fh-who">{x.person.name}</span>
                <span className="fh-what">
                  {/* PLA-I106-6: an address in a row is a named link. */}
                  <Enlazado text={x.text} />
                </span>
                {x.chip &&
                  (x.chip.page ? (
                    <button type="button" className="fh-chip" onClick={() => go(x.chip!.page!)} aria-label={w.goStop(x.chip.label)} data-control={`historial-ir-${x.chip.page}`}>
                      <span className="fh-chip-in">{x.chip.label}</span>
                    </button>
                  ) : (
                    <span className="fh-chip off">
                      <span className="fh-chip-in">{x.chip.label}</span>
                    </span>
                  ))}
              </li>
            ))}
          </ol>
        )}
      </div>
    </>
  );
};
