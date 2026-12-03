// PLA-I3-17: the owner's new screen, three places under one header (docs/screen.md). Reached only with the setting on
// (lib/pantalla SCREEN_PATHS); with it off none of these routes exist and Compañía is unchanged. The home is Inicio with either.
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { screenApi } from "@/lib/api";
import { words } from "@/lib/i18n";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { ScreenHeader, SCREEN_QUERY } from "@/components/pantalla/header";
import { TeTocaPlace } from "@/components/pantalla/te-toca";
import { PedirPlace } from "@/components/pantalla/pedir";
import { ProductoPlace } from "@/components/pantalla/producto";
import { Btn } from "@/components/corriente/parts";

const useScreen = () => useQuery({ queryKey: SCREEN_QUERY, queryFn: screenApi.read, refetchInterval: 15_000, staleTime: 5_000 });

const Frame = ({ place, children }: { place: string; children: ReactNode }) => {
  const q = useScreen();
  return (
    <div className="cor pan" data-pantalla={place}>
      <div className="pan-col">
        <ScreenHeader read={q.data} />
        {children}
      </div>
    </div>
  );
};

export function TeTocaPage() {
  const w = words(PANTALLA_WORDS);
  const q = useScreen();
  return (
    <Frame place="te-toca">
      {q.data ? (
        <TeTocaPlace read={q.data} />
      ) : q.isError ? (
        <div className="cor-card pan-empty">
          <p className="cor-text">{w.readError}</p>
          <Btn kind="secondary" onClick={() => void q.refetch()}>
            {w.retry}
          </Btn>
        </div>
      ) : (
        <div className="cor-skel" style={{ height: 160 }} role="status" aria-busy="true" aria-label={w.loading} />
      )}
    </Frame>
  );
}

export function PedirPage() {
  const q = useScreen();
  return (
    <Frame place="pedir">
      <PedirPlace paused={!!q.data?.stopped.paused} />
    </Frame>
  );
}

export function ProductoPage() {
  return (
    <Frame place="producto">
      <ProductoPlace />
    </Frame>
  );
}
