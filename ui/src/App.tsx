import { useQuery } from "@tanstack/react-query";
import { CloudOffIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { AppShell } from "@/components/app-shell";
import { LanguageSync } from "@/components/language-sync";
import { PlaniaMark } from "@/components/plania-mark";
import { Button } from "@/components/ui/button";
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
import { ProjectPage } from "@/pages/project";
import { TokensPage } from "@/pages/tokens";
import { CeoPage, CorrienteRedirect } from "@/pages/ceo";
import { CalidadPage } from "@/pages/calidad";
import { PedirPage, ProductoPage, TeTocaPage } from "@/pages/pantalla";
import { useScreenSetting } from "@/components/pantalla/setting";
import { LEGACY_REDIRECTS } from "@/lib/compania";
import { oldProjectHref } from "@/lib/corriente";

// What the cached app shows when the server can't be reached, e.g. a home-screen launch with no network.
// It retries on its own when the network comes back.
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
    <div className="flex min-h-svh flex-col items-center justify-center gap-4 bg-background px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-center">
      <PlaniaMark className="size-12" />
      <p className="flex items-center gap-2 font-display text-xl font-bold tracking-tight">
        {!online && <CloudOffIcon className="size-5 text-muted-foreground" aria-hidden />}
        {online ? "No se pudo conectar con Plania" : "Sin conexión"}
      </p>
      <p className="max-w-xs text-sm text-muted-foreground">
        {online ? "El servidor no responde. Revisa que esté encendido." : "Plania vuelve en cuanto haya red."}
      </p>
      <Button variant="outline" onClick={retry} disabled={retrying}>{retrying ? "Reintentando…" : "Reintentar"}</Button>
    </div>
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

// PLA-113: /p/<slug> opens La corriente unless Ajustes asked for the old page (?pagina). PLA-135: it was Archivo.
// PLA-I3-17: the screen setting picks the home. Off (the default) it is HomePage exactly as before; on, Te toca.
function Home() {
  const screen = useScreenSetting();
  if (screen === null) return null;
  return screen === "nueva" ? <TeTocaPage /> : <HomePage />;
}

// PLA-I3-17: Pedir and Producto exist only with the new screen on; with it off they go home, like any unknown path.
function OnNewScreen({ children }: { children: React.ReactNode }) {
  const screen = useScreenSetting();
  if (screen === null) return null;
  return screen === "nueva" ? <>{children}</> : <Navigate to="/" replace />;
}

function ProjectRoute() {
  const { slug = "" } = useParams();
  const location = useLocation();
  const to = oldProjectHref(slug, location.search);
  return to ? <Navigate to={to} replace /> : <ProjectPage />;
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
        <Route index element={<Home />} />
        <Route path="/pedir" element={<OnNewScreen><PedirPage /></OnNewScreen>} />
        <Route path="/producto" element={<OnNewScreen><ProductoPage /></OnNewScreen>} />
        <Route path="/te-toca" element={<Navigate to="/" replace />} />
        <Route path="/p/:slug" element={<ProjectRoute />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/machine" element={<MachinePage />} />
        <Route path="/machine/falta" element={<FaltaPage />} />
        <Route path="/novedades" element={<NovedadesPage />} />
        <Route path="/machine/limites" element={<LimitesPage />} />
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
        {/* AUDIT-5: the quality scoreboard. */}
        <Route path="/calidad" element={<CalidadPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      </Routes>
    </>
  );
}
