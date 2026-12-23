// PLA-I2-6: two sections of a project's Ajustes. «Cómo arranca la app» edits settings.capture when Máquinas' guess is
// wrong (PUT …/settings/capture). «Avanzado» (a section of the rail since the Ajustes redesign) has one row per advanced setting from the server's one list
// (src/mcp/settings-registry.ts), each saved alone (PUT …/settings/advanced); empty puts the default back. A token
// field takes a variable's name, never the token. The first field is the working branch (PLA-I2-5's setting).
// Wording and checks: @/lib/ajustes-avanzado.
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Ajustes as AjustesRead } from "@/lib/ajustes";
import {
  arranqueAvisos,
  arranqueBody,
  arranqueForm,
  avanzadoTexto,
  avanzadoValor,
  avanzadoWords,
  conEntrada,
  entradaDe,
  ENTRADAS,
  porDefecto,
  type Entrada,
  type ArranqueForm,
  type ArranqueRead,
  type AvanzadoRead,
} from "@/lib/ajustes-avanzado";
import { AjSelect, AjSwitch, Aviso, Falla, Seccion, useGuardar } from "./ajustes";
import { words } from "@/lib/i18n";
import { AJUSTES_VIEW_WORDS } from "@/lib/ajustes-words";

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

export const Arranque = ({ a }: { a: AjustesRead }) => {
  const [form, setForm] = useState<ArranqueForm>(arranqueForm(a.capture));
  const save = useGuardar(a.slug, (capture: ArranqueRead | null) => api.ajustesArranque(a.slug, { version: a.version, capture }));
  const out = arranqueBody(form);
  // Ajustes redesign: every line that is not right shows at once, and its field is marked (canvas board AjArranqueNoVale).
  const avisos = out.ok ? [] : arranqueAvisos(form);
  const malos = new Set(avisos.map((x) => x.campo));
  const ARRANQUE = avanzadoWords().arranque;
  const v = words(AJUSTES_VIEW_WORDS);
  const field = (k: Exclude<keyof ArranqueForm, "pages">, w: { label: string; hint: string }, extra?: string) => {
    const id = `arranque-${k}`;
    return (
      <div className={cls("aj-field", extra)}>
        <label className="aj-label" htmlFor={id}>
          {w.label}
        </label>
        <input id={id} className={cls("aj-input mono", malos.has(k) && "mal")} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} autoComplete="off" spellCheck={false} aria-invalid={malos.has(k) || undefined} data-campo={id} />
        {w.hint && <p className="aj-cap">{w.hint}</p>}
      </div>
    );
  };
  return (
    <Seccion id="arranque" titulo={ARRANQUE.titulo} texto={ARRANQUE.texto}>
      <form
        className="aj-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (out.ok) save.mutate(out.capture);
        }}
      >
        {!a.capture && <p className="aj-cap">{ARRANQUE.vacio}</p>}
        <div className="aj-fields">
          {field("start_command", ARRANQUE.comando)}
          <div className="aj-two">
            {field("port", ARRANQUE.puerto, "uno")}
            {field("ready_path", ARRANQUE.lista, "dos")}
          </div>
          {field("install_command", ARRANQUE.instalar)}
          {field("migrate_command", ARRANQUE.migrar)}
          {field("seed_command", ARRANQUE.sembrar)}
          <div className="aj-field">
            <label className="aj-label" htmlFor="arranque-paginas">
              {ARRANQUE.paginas.label}
            </label>
            <textarea id="arranque-paginas" className={cls("aj-input mono area", malos.has("pages") && "mal")} rows={4} value={form.pages} onChange={(e) => setForm({ ...form, pages: e.target.value })} spellCheck={false} aria-invalid={malos.has("pages") || undefined} data-campo="arranque-paginas" />
            <p className="aj-cap">{ARRANQUE.paginas.hint}</p>
          </div>
        </div>
        {!out.ok && (
          <div className="aj-avisos">
            {(avisos.length ? avisos.map((x) => x.aviso) : [out.aviso]).map((t) => (
              <Aviso key={t}>{t}</Aviso>
            ))}
          </div>
        )}
        <Falla error={save.error} />
        <div className="aj-acts">
          <button type="submit" className="aj-btn white" disabled={!out.ok || save.isPending} data-control="guardar-arranque">
            {save.isPending ? v.saving : v.save}
          </button>
        </div>
      </form>
    </Seccion>
  );
};

// PLA-I99-12 (ADR 0022): «Velocidad al construir» leads with the one choice an owner makes there, as a select: whether an
// initiative goes into the test copy whole at the end (settings.velocidad.una_rama) or step by step. It saves the whole
// setting with only that part changed; the rest stays in the expert editor under it.
const Entrada = ({ a, f }: { a: AjustesRead; f: AvanzadoRead }) => {
  const save = useGuardar(a.slug, (value: unknown) => api.ajustesAvanzado(a.slug, { version: a.version, field: f.field, value }));
  const w = avanzadoWords().entrada;
  const id = "avanzado-velocidad-entrada";
  return (
    <div className="aj-entrada" data-entrada={entradaDe(f.value) || "auto"}>
      <label className="aj-label" htmlFor={id}>
        {w.label}
      </label>
      <AjSelect id={id} className="full" value={entradaDe(f.value)} disabled={save.isPending} onChange={(e) => save.mutate(conEntrada(f.value, e.target.value as Entrada))} data-campo={id}>
        {ENTRADAS.map((o) => (
          <option key={o || "auto"} value={o}>
            {w.opciones[o]}
          </option>
        ))}
      </AjSelect>
      <p className="aj-cap">{w.texto}</p>
      <Falla error={save.error} />
    </div>
  );
};

/** One row of «Avanzado»: what it is and what holds if left empty on the left, its control on the right. «Guardar» only
 *  exists while the row changed and is valid; a switch or a list saves as soon as it changes. */
const Campo = ({ a, f, onCambio }: { a: AjustesRead; f: AvanzadoRead; onCambio: (field: string, sinGuardar: boolean) => void }) => {
  const [text, setText] = useState(avanzadoTexto(f));
  const save = useGuardar(a.slug, (value: unknown) => api.ajustesAvanzado(a.slug, { version: a.version, field: f.field, value }));
  const aw = avanzadoWords();
  const v = words(AJUSTES_VIEW_WORDS);
  const label = aw.etiquetas[f.field] ?? f.field;
  const id = `avanzado-${f.field}`;
  const parsed = avanzadoValor(f.editor, text, undefined, f.field);
  const changed = text !== avanzadoTexto(f);
  useEffect(() => onCambio(f.field, changed), [f.field, changed, onCambio]);
  const guardar = changed && parsed.ok && (
    <button type="submit" className="aj-btn sec" disabled={save.isPending} data-control="guardar-avanzado">
      {save.isPending ? v.saving : v.save}
    </button>
  );
  const texto = (rows: number) =>
    f.editor === "json" ? (
      <textarea id={id} className={cls("aj-input mono area", !parsed.ok && "mal")} rows={rows} value={text} onChange={(e) => setText(e.target.value)} placeholder="{ }" spellCheck={false} aria-invalid={!parsed.ok || undefined} data-campo={id} />
    ) : (
      <input id={id} className={cls("aj-input mono", f.editor === "number" && "corto", !parsed.ok && "mal")} inputMode={f.editor === "number" ? "numeric" : undefined} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={!parsed.ok || undefined} data-campo={id} />
    );
  const rows = Math.max(1, text.split("\n").length);
  return (
    <li className="aj-av-row" data-avanzado={f.field} data-ajuste={f.key}>
      <div className="aj-av-tx">
        <h3 className="aj-h3">
          <label htmlFor={f.editor === "switch" || f.field === "velocidad" ? undefined : id}>{label}</label>
        </h3>
        <p className="aj-p small muted">{f.frase}</p>
        <p className="aj-cap dim">{porDefecto(f)}</p>
      </div>
      <div className="aj-av-ctl">
        {f.editor === "switch" ? (
          <AjSwitch id={id} on={f.value === null ? true : f.value === true} label={label} mostrar={false} onChange={(on) => save.mutate(on)} disabled={save.isPending} data-campo={id} />
        ) : f.editor === "select" ? (
          <AjSelect id={id} className="full" aria-label={label} value={typeof f.value === "string" ? f.value : ""} disabled={save.isPending} onChange={(e) => save.mutate(e.target.value || null)} data-campo={id}>
            <option value="">{aw.automatico}</option>
            {(f.options ?? []).map((o) => (
              <option key={o} value={o}>
                {aw.opciones[o] ?? o}
              </option>
            ))}
          </AjSelect>
        ) : f.field === "velocidad" ? (
          <>
            <Entrada a={a} f={f} />
            <details className="aj-experto" data-experto="velocidad">
              <summary>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="m6 4 4 4-4 4" />
                </svg>
                {aw.entrada.experto}
              </summary>
              <form
                className="aj-av-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (parsed.ok) save.mutate(parsed.value);
                }}
              >
                {texto(Math.max(3, rows))}
                {!parsed.ok && <Aviso>{parsed.aviso}</Aviso>}
                {guardar}
              </form>
            </details>
          </>
        ) : (
          <form
            className="aj-av-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (parsed.ok) save.mutate(parsed.value);
            }}
          >
            <span className="aj-av-line">
              {texto(rows)}
              {f.editor !== "json" && guardar}
            </span>
            {!parsed.ok && <Aviso>{parsed.aviso}</Aviso>}
            {f.editor === "json" && guardar}
          </form>
        )}
        <Falla error={save.error} />
      </div>
    </li>
  );
};

/** Ajustes redesign: «Avanzado» is a section of the rail; its line says how many rows are half edited. */
export const Avanzado = ({ a, onSinGuardar }: { a: AjustesRead; onSinGuardar?: (n: number) => void }) => {
  const [sucios, setSucios] = useState<ReadonlySet<string>>(() => new Set());
  const onCambio = useCallback((field: string, sucio: boolean) => setSucios((s) => (s.has(field) === sucio ? s : sucio ? new Set([...s, field]) : new Set([...s].filter((x) => x !== field)))), []);
  useEffect(() => onSinGuardar?.(sucios.size), [sucios, onSinGuardar]);
  useEffect(() => () => onSinGuardar?.(0), [onSinGuardar]);
  return (
    <Seccion id="avanzado" titulo={avanzadoWords().seccion.titulo} texto={avanzadoWords().seccion.texto}>
      <ul className="aj-av-list">
        {a.avanzado.map((f) => (
          <Campo key={`${f.field}:${a.version}`} a={a} f={f} onCambio={onCambio} />
        ))}
      </ul>
    </Seccion>
  );
};
