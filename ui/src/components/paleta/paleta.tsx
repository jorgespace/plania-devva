// The Pedir palette: one field, from any screen, to ask a project for something or go somewhere (ADR 0008). Its keys,
// rows and starting project are pure and tested in ui/src/lib/paleta.ts; this file draws them and sends.
//
// Motion. On a computer it opens with ⌘K many times a day, so it opens and closes with no animation at all, and the
// chosen row moves with no transition: anything else would make the key feel slow. On a phone it opens from a tap, so
// it rises as a sheet from the bottom edge (300ms on the drawer curve, 200ms down); reduced motion keeps the fade only.
import { useQueryClient } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { ProjectMark } from "@/components/plania-mark";
import { Ico } from "@/components/noche-ico";
import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { ASK_MAX, modesOf, nextMode, type AskMode } from "@/lib/corriente";
import { askedLine } from "@/lib/edificio";
import { agrupar, atajo, atajoTexto, esMac, filasDe, mover, paletaWords, proyectoDeRuta, proyectoInicial, type Fila, type Lugar, type ProyectoLista } from "@/lib/paleta";
import { cn } from "@/lib/utils";

// PLA-I2-10: the ask modes in the screen's language (fixed for the page load).
const MODES = modesOf();
// The project asked last on this device; the same key Inicio's field used, so nobody loses their choice.
const ULTIMO = "plania.pedir.project";
// The field grows with the words up to this height, then scrolls.
const MAX_CAMPO_PX = 160;

const mac = typeof navigator !== "undefined" && esMac(navigator.platform || navigator.userAgent);

function leerUltimo(): string | null {
  try {
    return localStorage.getItem(ULTIMO);
  } catch {
    return null;
  }
}

function guardarUltimo(slug: string) {
  try {
    localStorage.setItem(ULTIMO, slug);
  } catch {
    // Private mode: the palette starts on the screen's project or the first one.
  }
}

/** ⌘K / Ctrl+K anywhere in the app: opens the palette, or closes it; never over another dialog. */
export function useAtajoPaleta(abierta: boolean, setAbierta: (v: boolean) => void, activo: boolean) {
  useEffect(() => {
    if (!activo) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const otroDialogo = !!document.querySelector('[role="dialog"]:not([data-paleta]), [role="alertdialog"]');
      const que = atajo({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }, mac, { abierta, otroDialogo });
      if (!que) return;
      e.preventDefault();
      setAbierta(que === "abrir");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [abierta, setAbierta, activo]);
}

// Another place that asks (Inicio's sleeping city) opens the shell's one palette with this event.
const ABRIR = "plania:paleta-abrir";
export const abrirPaleta = () => window.dispatchEvent(new Event(ABRIR));
export function useAbrirPaleta(setAbierta: (v: boolean) => void, activo: boolean) {
  useEffect(() => {
    if (!activo) return;
    const abre = () => setAbierta(true);
    window.addEventListener(ABRIR, abre);
    return () => window.removeEventListener(ABRIR, abre);
  }, [setAbierta, activo]);
}

/** The header's way in: «Pedir ⌘K» on a computer, the icon alone in a 44px circle on a phone (boards Barra, MovilBarra). */
export function PaletaBoton({ onAbrir }: { onAbrir: () => void }) {
  const w = paletaWords();
  return (
    <button
      type="button"
      className="bi-pedir"
      onClick={onAbrir}
      aria-label={w.abrir}
      aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
      data-control="paleta-abrir"
    >
      <Ico name="pedir" size={15} />
      <span className="max-sm:sr-only">{w.abrir}</span>
      <kbd className="bi-kbd max-sm:hidden" aria-hidden>
        {atajoTexto(mac)}
      </kbd>
    </button>
  );
}

// A row as the canvas draws it (board Paleta): an icon, the title over its caption, and «Enter» on the chosen one.
function FilaVista({ f, modo, texto, enviando, nombre, elegida }: { f: Fila; modo: AskMode; texto: string; enviando: boolean; nombre: (slug: string) => string; elegida: boolean }) {
  const w = paletaWords();
  let icono: ReactNode;
  let titulo: ReactNode;
  let pie: ReactNode = null;
  if (f.kind === "pedir") {
    icono = enviando ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : <Ico name="pedir" size={16} />;
    titulo = enviando ? w.enviando : modo === "pregunta" ? w.preguntarEn(nombre(f.slug)) : w.pedirEn(nombre(f.slug));
    pie = f.listo ? <span className="pl-dicho">{texto.trim()}</span> : w.escribe;
  } else if (f.kind === "pantalla") {
    icono = <Ico name="next" size={16} />;
    titulo = f.label;
    pie = w.pagina;
  } else {
    icono = <ProjectMark slug={f.slug} className="size-4 shrink-0" />;
    titulo = f.title;
    pie = f.kind === "destino" ? w.usar : w.proyecto;
  }
  return (
    <>
      <span className={cn("pl-ico", f.kind === "pedir" && "azul")}>{icono}</span>
      <span className="pl-txt">
        <span className="pl-t">{titulo}</span>
        <span className="pl-s">{pie}</span>
      </span>
      {elegida ? (
        <kbd className="bi-kbd" aria-hidden>
          Enter
        </kbd>
      ) : null}
    </>
  );
}

export function Paleta({ abierta, onAbierta, proyectos, pantallas }: { abierta: boolean; onAbierta: (v: boolean) => void; proyectos: ProyectoLista[]; pantallas: Lugar[] }) {
  const w = paletaWords();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const campo = useRef<HTMLTextAreaElement>(null);
  const listaId = useId();
  const [texto, setTexto] = useState("");
  const [modo, setModo] = useState<AskMode>("forma");
  const [destino, setDestino] = useState<string | null>(null);
  const [activa, setActiva] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [fallo, setFallo] = useState(false);

  // Each opening starts on the screen's project (or the last one asked); an unsent draft stays.
  useEffect(() => {
    if (!abierta) return;
    setDestino(proyectoInicial(proyectos.map((p) => p.slug), proyectoDeRuta(location.pathname, location.search), leerUltimo()));
    setActiva(0);
    setFallo(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta]);

  // The field grows with the words, as Inicio's did.
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_CAMPO_PX)}px`;
  }, [texto, abierta]);

  const filas = filasDe(texto, proyectos, pantallas, destino);
  const i = Math.min(activa, Math.max(filas.length - 1, 0));
  const nombre = (slug: string) => proyectos.find((p) => p.slug === slug)?.title ?? slug;
  const linea = MODES.find((m) => m.id === modo)?.line ?? "";

  async function enviar(slug: string) {
    const dicho = texto.trim();
    if (!dicho || enviando) return;
    setEnviando(true);
    setFallo(false);
    try {
      const r = await api.askProject(slug, { text: dicho, mode: modo });
      toast(askedLine({ ...r, mode: r.mode ?? modo }, nombre(slug)));
      guardarUltimo(slug);
      setTexto("");
      setModo("forma");
      onAbierta(false);
      void queryClient.invalidateQueries({ queryKey: ["project", slug] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    } catch {
      // It stays open with the words, so nothing typed is lost.
      setFallo(true);
    } finally {
      setEnviando(false);
    }
  }

  function activar(f: Fila | undefined) {
    if (!f) return;
    if (f.kind === "pedir") return void enviar(f.slug);
    if (f.kind === "destino") {
      setDestino(f.slug);
      setTexto("");
      setActiva(0);
      campo.current?.focus();
      return;
    }
    onAbierta(false);
    navigate(f.to);
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      setModo((m) => nextMode(m));
      return;
    }
    // Arrows choose a row while the words are one line; inside a longer text they move the caret.
    if (!texto.includes("\n")) {
      const j = mover(i, filas.length, e.key);
      if (j !== null) {
        e.preventDefault();
        setActiva(j);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      activar(filas[i]);
    }
  }

  const filaId = (n: number) => `${listaId}-${n}`;
  // The chosen row stays in view as the arrows move it (instantly: the key must feel immediate).
  useEffect(() => {
    if (abierta) document.getElementById(filaId(i))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, abierta]);
  const enArroba = texto.startsWith("@");

  return (
    <Dialog open={abierta} onOpenChange={(v) => !enviando && onAbierta(v)}>
      <DialogPortal>
        <DialogOverlay className="bi-pal-velo data-open:animate-none data-closed:animate-none max-sm:data-open:animate-in max-sm:data-open:fade-in-0 max-sm:data-closed:animate-out max-sm:data-closed:fade-out-0 max-sm:duration-200" />
        <DialogPrimitive.Content
          data-paleta
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            campo.current?.focus();
          }}
          className={cn(
            // The night look (boards Paleta, PaletaNada): a floating sheet, 640px, radius 28. Styles: barra-inicio.css.
            "bi-pal outline-none",
            // A phone: a sheet on the bottom edge, full width, clear of the home indicator.
            "max-sm:data-open:animate-in max-sm:data-open:slide-in-from-bottom max-sm:data-open:duration-300 max-sm:data-closed:animate-out max-sm:data-closed:slide-out-to-bottom max-sm:data-closed:duration-200 max-sm:ease-[cubic-bezier(0.32,0.72,0,1)]",
            "motion-reduce:max-sm:data-open:slide-in-from-bottom-0 motion-reduce:max-sm:data-closed:slide-out-to-bottom-0 motion-reduce:max-sm:data-open:fade-in-0 motion-reduce:max-sm:data-closed:fade-out-0",
          )}
        >
          <DialogPrimitive.Title className="sr-only">{w.titulo}</DialogPrimitive.Title>

          <div className="pl-cabeza">
            <span className="pl-ico azul pl-ico-campo">
              <Ico name="pedir" size={18} />
            </span>
            {/* Where the words go. A press (or typing @) lists the projects in the rows. */}
            {destino && !enArroba ? (
              <button
                type="button"
                className="pl-chip"
                aria-label={w.cambiarProyecto(nombre(destino))}
                onClick={() => {
                  setTexto("@");
                  setActiva(0);
                  campo.current?.focus();
                }}
                data-control="paleta-proyecto"
              >
                <ProjectMark slug={destino} className="size-5 shrink-0" />
                <span className="truncate">{nombre(destino)}</span>
              </button>
            ) : null}
            <textarea
              ref={campo}
              rows={1}
              value={texto}
              maxLength={ASK_MAX}
              onChange={(e) => {
                setTexto(e.target.value);
                setActiva(0);
                setFallo(false);
              }}
              onKeyDown={onKey}
              placeholder={enArroba ? w.placeholderDestino : w.placeholder}
              aria-label={w.campo}
              role="combobox"
              aria-expanded={filas.length > 0}
              aria-controls={listaId}
              aria-activedescendant={filas.length ? filaId(i) : undefined}
              aria-autocomplete="list"
              enterKeyHint={filas[i]?.kind === "pedir" ? "send" : "go"}
              className="pl-campo"
              data-campo="paleta"
            />
            <kbd className="bi-kbd max-sm:hidden" aria-hidden>
              Esc
            </kbd>
          </div>

          {/* How: the three modes, as La corriente's bar has them. Shift+Tab steps through them from the field. */}
          {!enArroba ? (
            <div className="pl-modos">
              <span role="group" aria-label={w.como} className="bi-seg">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={modo === m.id}
                    data-mode={m.id}
                    onClick={() => {
                      setModo(m.id);
                      campo.current?.focus();
                    }}
                    className="bi-seg-b"
                  >
                    {m.name}
                  </button>
                ))}
              </span>
              <span className="pl-linea">{linea}</span>
              {texto.length > ASK_MAX * 0.9 ? (
                <span aria-live="polite" className="pl-linea tabular-nums">
                  {texto.length} / {ASK_MAX}
                </span>
              ) : null}
            </div>
          ) : null}

          {/* One listbox; each section (projects, pages) is a group under its own title. Pedir heads it, untitled. */}
          <div id={listaId} role="listbox" aria-label={w.titulo} className="pl-lista">
            {filas.length === 0 ? (
              <p className="pl-nada">{w.nada}</p>
            ) : (
              agrupar(filas).map((g) => {
                const tituloId = g.seccion ? `${listaId}-${g.seccion}` : undefined;
                return (
                  <div key={`${g.seccion ?? "pedir"}-${g.filas[0]!.n}`} role="group" aria-labelledby={tituloId} className="pl-grupo" data-seccion-paleta={g.seccion ?? "pedir"}>
                    {g.seccion ? (
                      <p id={tituloId} className="pl-kicker">
                        {g.seccion === "paginas" ? w.paginas : w.proyectos}
                      </p>
                    ) : null}
                    {g.filas.map(({ fila: f, n }) => (
                      <div
                        key={`${f.kind}-${"slug" in f ? f.slug : f.to}`}
                        id={filaId(n)}
                        role="option"
                        aria-selected={n === i}
                        aria-disabled={f.kind === "pedir" && (!f.listo || enviando) ? true : undefined}
                        onMouseMove={() => n !== i && setActiva(n)}
                        onClick={() => activar(f)}
                        className="pl-fila"
                        data-fila={f.kind}
                      >
                        <FilaVista f={f} modo={modo} texto={texto} enviando={enviando} nombre={nombre} elegida={n === i} />
                      </div>
                    ))}
                  </div>
                );
              })
            )}
          </div>

          {/* A send that failed (board PaletaNada): the words stay in the field, and Enter sends them again. */}
          {fallo ? (
            <p role="alert" className="pl-fallo" data-paleta-fallo>
              <Ico name="warn" size={16} />
              <span>{w.fallo}</span>
            </p>
          ) : null}

          {/* The keys, on a computer only. */}
          <p className="pl-teclas" aria-hidden>
            <span>{w.teclas.enter}</span>
            <span>{w.teclas.flechas}</span>
            {!enArroba ? <span>{w.teclas.modo}</span> : null}
            <span>{w.teclas.arroba}</span>
            <span>{w.teclas.esc}</span>
          </p>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
