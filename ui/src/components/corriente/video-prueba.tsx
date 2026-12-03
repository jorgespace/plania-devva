// PLA-I3-10 (Video de prueba): the verifier's clip on the delivery card. Old version on the left failing, new on the
// right passing, played frame by frame from the clip's manifest (no video file: see docs/world.md). The block and its
// words come from ui/src/lib/video-prueba.ts; this file only plays it. Nothing shows without the world or a clip.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { Label } from "./parts";
import { clipBlocks, frameAt, VIDEO_WORDS, type ClipBlock } from "@/lib/video-prueba";

const TICK = 100;

export const ClipPlayer = ({ b }: { b: ClipBlock }) => {
  const w = words(VIDEO_WORDS);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setElapsed((e) => {
        const next = e + TICK;
        if (next >= b.durationMs) setPlaying(false);
        return Math.min(next, b.durationMs);
      });
    }, TICK);
    return () => clearInterval(t);
  }, [playing, b.durationMs]);
  const i = frameAt(b, elapsed);
  const f = b.frames[i]!;
  const ended = elapsed >= b.durationMs;
  return (
    <figure className="cor-clip" data-clip={b.id} aria-label={b.aria}>
      <div className="cor-imgs-pair" data-clip-pair>
        <div data-side="old">
          <img src={f.old.url} alt={b.left} />
          <span className="cor-clip-side bad">{b.left}</span>
        </div>
        <div data-side="new">
          <img src={f.new.url} alt={b.right} />
          <span className="cor-clip-side ok">{b.right}</span>
        </div>
      </div>
      <figcaption>
        <q>{b.caption}</q>
        <span className="cor-text">
          {w.frame(i + 1, b.frames.length)} · {b.length}{" "}
          <button type="button" className="cor-inline" onClick={() => (ended ? (setElapsed(0), setPlaying(true)) : setPlaying((x) => !x))} data-control="clip-play">
            {ended ? w.again : playing ? w.pause : w.play}
          </button>
        </span>
        <span className="cor-text" data-clip-reviewed>
          {b.reviewed}
        </span>
        {b.others && (
          <span className={`cor-state ${b.othersOk ? "ok" : "bad"}`} data-clip-others>
            {b.others}
          </span>
        )}
      </figcaption>
    </figure>
  );
};

/** The card's clip section: one player per behaviour with a clip that still proves it. */
export const VideoPrueba = ({ slug, taskKey }: { slug: string; taskKey: string | null | undefined }) => {
  const q = useQuery({ queryKey: ["world-clips", slug, taskKey], queryFn: () => api.worldClips(slug, taskKey!), enabled: !!taskKey, staleTime: 30_000, retry: false });
  const blocks = clipBlocks(q.data);
  if (!blocks.length) return null;
  return (
    <section className="cor-ev" aria-label={blocks[0]!.title} data-video-prueba>
      <Label as="h2">{blocks[0]!.title}</Label>
      {blocks.map((b) => (
        <ClipPlayer key={b.id} b={b} />
      ))}
    </section>
  );
};
