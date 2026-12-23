// NEWPROJ-7: Borrar proyecto, a sheet like the others in hojas.tsx (?hoja=borrar:<slug>). It names the project, says
// what stops, what goes and what stays (its code and repo), and needs the project's name typed and the owner's code
// before the button turns on. The words are in lib/borrar.ts. After the delete the screen goes back to the company.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, api, type OrgProject } from "@/lib/api";
import { BORRAR_WORDS, borrarButton, borrarDone, borrarError, borrarRows, borrarTitle, borrarUndo, canBorrar, nameHint } from "@/lib/borrar";
import { words } from "@/lib/i18n";
import { Hoja } from "./hojas";

export const BorrarProyecto = ({ p, onClose, onDone }: { p: OrgProject; onClose: () => void; onDone: () => void }) => {
  const w = words(BORRAR_WORDS);
  const client = useQueryClient();
  const [typed, setTyped] = useState("");
  const [code, setCode] = useState("");
  const running = p.team.filter((m) => m.state === "running").length;
  const del = useMutation({
    mutationFn: () => api.deleteProject(p.slug, code),
    onSuccess: () => {
      toast(borrarDone(p.title));
      void client.invalidateQueries({ queryKey: ["company"] });
      // With the last project gone the first-delivery guide starts over on Inicio (src/api/guia.ts).
      void client.invalidateQueries({ queryKey: ["guia"] });
      void client.invalidateQueries({ queryKey: ["projects"] });
      onDone();
    },
    onError: () => setCode(""),
  });
  const ready = canBorrar(typed, p.title, code) && !del.isPending;
  return (
    <Hoja label={w.sheet} title={borrarTitle(p.title)} onClose={onClose} tone="red">
      {/* Ajustes redesign (canvas boards AjBorrarHoja, AjBorrarHojaError): drawn by ajustes-nuevo.css from .aj-borrar. */}
      <div className="aj-borrar">
        <dl className="aj-borrar-rows">
          {borrarRows(p.title, running).map(([k, v]) => (
            <div key={k}>
              <dt>
                <span className="aj-label">{k}</span>
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="aj-borrar-undo">{borrarUndo()}</p>
        <form
          className="aj-borrar-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) del.mutate();
          }}
        >
          <span className="aj-borrar-two">
            <label className="aj-field nombre">
              <span className="aj-label">{nameHint(p.title)}</span>
              <input className="aj-input" value={typed} maxLength={80} autoComplete="off" onChange={(e) => setTyped(e.target.value)} data-control="borrar-nombre" />
            </label>
            <label className="aj-field codigo">
              <span className="aj-label">{w.code}</span>
              <input
                className="aj-input mono"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                aria-label={w.code}
                data-control="borrar-codigo"
              />
            </label>
          </span>
          {del.isError && (
            <p className="aj-falla" role="alert">
              {borrarError(del.error instanceof ApiError ? del.error.code : "")}
            </p>
          )}
          <div className="aj-borrar-acts">
            <button type="button" className="aj-btn quiet" onClick={onClose}>
              {w.cancel}
            </button>
            <button type="submit" className="aj-btn red big" disabled={!ready} data-control="borrar-si">
              {borrarButton(p.title, del.isPending)}
            </button>
          </div>
        </form>
      </div>
    </Hoja>
  );
};
