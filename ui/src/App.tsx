import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { AppShell } from "@/components/app-shell";
import { LanguageSync } from "@/components/language-sync";
import { Btn } from "@/components/corriente/parts";
import { Mark, Night, RetryIcon, Sheet, WarnIcon } from "@/components/entrada/parts";
import { api, isUnauthorized } from "@/lib/api";
import { useOnline } from "@/lib/live";
import { InboxPage } from "@/pages/inbox";
import { LoginPage } from "@/pages/login";
import { MachinePage } from "@/pages/machine";
import { FaltaPage } from "@/pages/falta";
import { NovedadesPage } from "@/pages/novedades";
import { PrimerArranqueFaltaPage, PrimerArranquePage } from "@/pages/primer-arranque";
import { LimitesPage } from "@/pages/limites";
import { HomePage } from "@/pages/home";
import { ProgressDayPage, ProgressItemPage, ProgressProjectPage, ProgressYearPage } from "@/pages/progreso-detail";
import { ProgresoPage } from "@/pages/progreso";
import { TokensPage } from "@/pages/tokens";
import { LightPage } from "@/pages/light";
import { CeoPage, CorrienteRedirect } from "@/pages/ceo";
import { CalidadPage } from "@/pages/calidad";
import { TeTocaPage } from "@/pages/pantalla";
import { SCREEN_PATHS } from "@/lib/pantalla";
import { LEGACY_REDIRECTS } from "@/lib/compania";
import { oldProjectHref } from "@/lib/corriente";

// What the cached app shows when the server can't be reached, e.g. a home-screen launch with no network.
// It retries on its own when the network comes back. Night look (board SinConexion), styles in entrada.css.
function Unreachable({ retry, retrying }: { retry: () => void; retrying: boolean }) {
  const online = useOnline();
  const wasOffline = useRef(!online);
  useEffect(() => {
    if (!online) wasOffline.current = true;
    else if (wasOffline.current) {
      wasOffline.current = false;
      retry();
    }
  }, [online, retry]);
  return (
    <Night>
      <Sheet size="center">
        <Mark large />
        <div className="en-title">
          <span>
            <WarnIcon size={18} />
          </span>
          <h1>{online ? "No se pudo conectar con Plania" : "Sin conexión"}</h1>
        </div>
        <p>{online ? "El servidor no responde. Revisa que esté encendido." : "Plania vuelve en cuanto haya red."}</p>
        <Btn kind={online ? "primary" : "secondary"} onClick={retry} disabled={retrying}>
          {retrying ? null : online ? <RetryIcon /> : null}
          {retrying ? "Reintentando…" : "Reintentar"}
        </Btn>
      </Sheet>
    </Night>
  );
}

// Sends anyone without a valid session to /login, remembering where they were going.
function RequireSession({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const session = useQuery({ queryKey: ["session"], queryFn: api.session, retry: false, staleTime: 60_000 });
  if (session.isPending) return null;
  if (session.isError) {
    if (isUnauthorized(session.error)) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
    return <Unreachable retry={session.refetch} retrying={session.isFetching} />;
  }
  return <>{children}</>;
}

// PLA-113: /p/<slug> opens La corriente. The old project page it kept behind ?pagina is gone.
function ProjectRoute() {
  const { slug = "" } = useParams();
  const location = useLocation();
  const to = oldProjectHref(slug, location.search);
  return <Navigate to={to} replace />;
}


export function App() {
  return (
    <>
      {/* PLA-I2-10: the screen follows the install's language. */}
      <LanguageSync />
      <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/primer-arranque" element={<PrimerArranquePage />} />
      <Route path="/primer-arranque/falta" element={<PrimerArranqueFaltaPage />} />
      <Route element={<RequireSession><AppShell /></RequireSession>}>
        <Route index element={<HomePage />} />
        <Route path="/p/:slug" element={<ProjectRoute />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/machine" element={<MachinePage />} />
        <Route path="/machine/falta" element={<FaltaPage />} />
        <Route path="/novedades" element={<NovedadesPage />} />
        <Route path="/machine/limites" element={<LimitesPage />} />
        <Route path="/progreso" element={<ProgresoPage />} />
        <Route path="/progreso/dia/:date" element={<ProgressDayPage />} />
        <Route path="/progreso/anio/:year" element={<ProgressYearPage />} />
        <Route path="/progreso/proyecto/:slug" element={<ProgressProjectPage />} />
        <Route path="/progreso/:slug/:key" element={<ProgressItemPage />} />
        <Route path="/ceo" element={<CeoPage />} />
        {/* PLA-I62-9: La corriente was built at /corriente; it is Compañía now. */}
        <Route path="/corriente" element={<CorrienteRedirect />} />
        {/* PLA-I63-5: the brief lives in Compañía; the old address stays for saved links and notices. */}
        <Route path="/brief" element={<Navigate to="/ceo?v=brief" replace />} />
        {/* PLA-I30-2: Ahora, Metas and Equipo live on Compañía now. */}
        {Object.entries(LEGACY_REDIRECTS).map(([from, to]) => (
          <Route key={from} path={from} element={<Navigate to={to} replace />} />
        ))}
        <Route path="/tokens" element={<TokensPage />} />
        <Route path="/light" element={<LightPage />} />
        {/* AUDIT-5: the quality scoreboard. */}
        <Route path="/calidad" element={<CalidadPage />} />
        <Route path={SCREEN_PATHS.teToca} element={<TeTocaPage />} />
        {/* PLA-373: the Pedir page is gone; its address lands on Proyectos' own Pedir. */}
        <Route path={SCREEN_PATHS.pedir} element={<Navigate to="/ceo?v=pedir" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      </Routes>
    </>
  );
}
