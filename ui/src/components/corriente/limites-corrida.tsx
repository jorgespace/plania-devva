// PLA-I2-6: Plomería's «Cada corrida» block: the turns, minutes and rest between runs every run meets. Each field saves
// alone (PUT /api/company/settings). Wording and bounds: @/lib/limites-corrida. Night look (board Plomeria): one glass
// card, the three fields side by side, a field out of range drawn red with what it takes.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { LIMITES_WORDS, deFabrica, limiteAviso, limitesCorrida, limiteValor, type LimiteCorrida } from "@/lib/limites-corrida";
import { Btn } from "./parts";

const Fila = ({ k, value, canEdit, onSaved }: { k: LimiteCorrida; value: number; canEdit: boolean; onSaved: () => void }) => {
  const w = words(LIMITES_WORDS);
  const [text, setText] = useState(String(value));
  const save = useMutation({
    mutationFn: (n: number) => api.setRunnerSettings({ [k]: n }),
    onSuccess: () => (toast(w.guardado), onSaved()),
    onError: () => toast.error(w.noGuardo),
  });
  const l = limitesCorrida()[k];
  const n = limiteValor(k, text);
  const id = `limite-${k}`;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (n !== null) save.mutate(n);
      }}
      data-limite={k}
    >
      <label className="mqn-label" htmlFor={id}>
        {l.label}
      </label>
      <input id={id} inputMode="numeric" className="mqn-input mono" value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} aria-invalid={n === null ? true : undefined} aria-describedby={`${id}-ayuda`} />
      <p id={`${id}-ayuda`} className={`mqn-note ${n === null ? "bad" : ""}`}>
        {n === null ? limiteAviso(k) : `${l.texto} ${deFabrica(k)}`}
      </p>
      {canEdit && n !== null && n !== value && (
        <Btn kind="primary" small type="submit" disabled={save.isPending} data-control={`guardar-${id}`}>
          {w.guardar}
        </Btn>
      )}
      {save.isError && <p className="mqn-note bad">{w.noGuardo}</p>}
    </form>
  );
};

export const LimitesCorrida = ({ settings, canEdit, onSaved }: { settings: Record<LimiteCorrida, number>; canEdit: boolean; onSaved: () => void }) => {
  const w = words(LIMITES_WORDS);
  return (
    <section className="mqn-card mqn-sec" aria-label={w.titulo} data-block="cada-corrida">
      <h2 className="mqn-h3">{w.titulo}</h2>
      <p className="mqn-note">{w.texto}</p>
      <div className="mqn-pl-limits">
        {(Object.keys(limitesCorrida()) as LimiteCorrida[]).map((k) => (
          <Fila key={`${k}:${settings[k]}`} k={k} value={settings[k]} canEdit={canEdit} onSaved={onSaved} />
        ))}
      </div>
    </section>
  );
};
