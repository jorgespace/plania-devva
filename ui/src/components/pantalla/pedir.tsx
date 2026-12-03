// PLA-I3-17: Pedir, the new screen's place to ask. One bar (La corriente's own PedirBar, with Preguntar in it) sends
// through the request route that already exists (POST /api/company/projects/:slug/ask). From the phone he may add one
// screenshot and tap it to put pins, each with a note: the pins travel in the request's own words (lib/pantalla
// requestWithPins) and the picture is attached to the new request through the request pictures route.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api, uploadPedidoImage, type AskResult } from "@/lib/api";
import { ASK_MAX, hrefOf, type AskInput } from "@/lib/corriente";
import { words } from "@/lib/i18n";
import { pinAt, PIN_NOTE_MAX, PINS_MAX, requestWithPins, type Pin } from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { listedProjects } from "@/lib/proyectos-visibles";
import { PedirBar } from "@/components/corriente/pedir-bar";
import { Btn } from "@/components/corriente/parts";

export const PedirPlace = ({ paused }: { paused: boolean }) => {
  const w = words(PANTALLA_WORDS);
  const client = useQueryClient();
  const company = useQuery({ queryKey: ["company"], queryFn: api.company, staleTime: 15_000 });
  const projects = listedProjects(company.data?.projects ?? []);
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const img = useRef<HTMLImageElement>(null);

  const clear = () => {
    if (shot) URL.revokeObjectURL(shot.url);
    setShot(null);
    setPins([]);
  };
  const ask = async (slug: string, input: AskInput): Promise<AskResult> => {
    const question = input.mode === "pregunta";
    const withShot = !!shot && !question;
    const r = await api.askProject(slug, withShot ? { ...input, text: requestWithPins(input.text, pins, ASK_MAX) } : input);
    if (withShot && r.key) {
      try {
        await uploadPedidoImage(slug, r.key, shot.file);
        setNote(w.shotSent);
        clear();
      } catch {
        setNote(w.shotFailed);
      }
    } else if (shot && question) setNote(w.shotQuestion);
    void client.invalidateQueries({ queryKey: ["company"] });
    return r;
  };

  return (
    <section className="pan-group" aria-label={w.pedirTitle} data-pedir-place>
      <h1 className="pan-title">{w.pedirTitle}</h1>
      <p className="pan-sub">{w.pedirIntro}</p>
      {projects.length > 0 && <PedirBar projects={projects} disabled={paused} onAsk={ask} pedirTo={(slug) => hrefOf({ view: "pedir", extra: { p: slug } })} />}
      <div className="cor-card pan-card">
        <input
          ref={file}
          className="pan-file"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label={w.shot}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            clear();
            setNote(null);
            setShot({ file: f, url: URL.createObjectURL(f) });
          }}
        />
        {!shot ? (
          <Btn kind="secondary" onClick={() => file.current?.click()} data-control="captura">
            {w.shot}
          </Btn>
        ) : (
          <>
            <p className="pan-line muted">{w.shotHint}</p>
            <div className="pan-shot">
              <img
                ref={img}
                src={shot.url}
                alt={w.shot}
                onClick={(e) => {
                  if (pins.length >= PINS_MAX || !img.current) return;
                  setPins([...pins, { ...pinAt(e.clientX, e.clientY, img.current.getBoundingClientRect()), note: "" }]);
                }}
                data-shot
              />
              {pins.map((p, i) => (
                <span key={i} className="pan-pin" style={{ left: `${p.x}%`, top: `${p.y}%` }} aria-hidden>
                  {i + 1}
                </span>
              ))}
            </div>
            {pins.length >= PINS_MAX && <p className="pan-line muted">{w.pinsMax(PINS_MAX)}</p>}
            <ol className="pan-pins">
              {pins.map((p, i) => (
                <li key={i} className="pan-pin-row">
                  <span className="pan-pin-n" aria-hidden>
                    {i + 1}
                  </span>
                  <input
                    className="cor-input"
                    value={p.note}
                    maxLength={PIN_NOTE_MAX}
                    placeholder={w.pinPlaceholder}
                    aria-label={w.pinNote(i + 1)}
                    onChange={(e) => setPins(pins.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))}
                  />
                  <Btn kind="quiet" small aria-label={w.pinRemove(i + 1)} onClick={() => setPins(pins.filter((_, j) => j !== i))}>
                    ×
                  </Btn>
                </li>
              ))}
            </ol>
            <div className="pan-acts">
              <Btn kind="quiet" small onClick={clear}>
                {w.shotRemove}
              </Btn>
            </div>
          </>
        )}
        {note && (
          <p className="pan-line" role="status">
            {note}
          </p>
        )}
      </div>
    </section>
  );
};
