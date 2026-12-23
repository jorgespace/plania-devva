// PLA-I86-11 (fork PLA-I3-17): Te toca, the screen's own page (docs/screen.md). PLA-373: the only screen now, with no
// switch and no Pedir page (Proyectos has its own Pedir). The home is Inicio.
import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, RotateCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { screenApi } from "@/lib/api";
import { words } from "@/lib/i18n";
import { teTocaHead, watchLine } from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { ScreenHeader, SCREEN_QUERY } from "@/components/pantalla/header";
import { TeTocaPlace } from "@/components/pantalla/te-toca";
import { Btn } from "@/components/corriente/parts";

const watchFoot = (read: { watch: Parameters<typeof watchLine>[0] }, now: number) => {
  const l = watchLine(read.watch, now);
  return l.detail ? `${l.text} · ${l.detail}` : l.text;
};

export const useScreenRead = () => useQuery({ queryKey: SCREEN_QUERY, queryFn: screenApi.read, refetchInterval: 15_000, staleTime: 5_000 });

const Frame = ({ place, title, sub, children }: { place: string; title: string; sub?: string | null; children: ReactNode }) => {
  const q = useScreenRead();
  return (
    <div className={`cor pan ${q.data?.stopped.paused ? "frozen" : ""}`} data-pantalla={place}>
      <div className="pan-col">
        <ScreenHeader title={title} sub={sub} read={q.data} />
        {children}
        {/* MovilPantalla: a phone shows the watch line under the place, not in the header. */}
        {q.data && <p className="pan-watch-foot">{watchFoot(q.data, Date.now())}</p>}
      </div>
    </div>
  );
};

export function TeTocaPage() {
  const w = words(PANTALLA_WORDS);
  const q = useScreenRead();
  return (
    <Frame place="te-toca" title={w.teTocaTitle} sub={q.data?.cards.length ? teTocaHead(q.data.cards) : null}>
      {q.data ? (
        <TeTocaPlace read={q.data} />
      ) : q.isError ? (
        <div className="pan-notice" role="status">
          <AlertTriangleIcon aria-hidden />
          <span>{w.readError}</span>
          <Btn kind="secondary" small onClick={() => void q.refetch()} data-control="reintentar">
            <RotateCwIcon aria-hidden />
            {w.retry}
          </Btn>
        </div>
      ) : (
        <div className="pan-skel" role="status" aria-busy="true" aria-label={w.loading}>
          <i aria-hidden />
          <i aria-hidden />
          <i aria-hidden />
        </div>
      )}
    </Frame>
  );
}

