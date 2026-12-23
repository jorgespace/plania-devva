import { useQuery, useQueryClient } from "@tanstack/react-query";
import { forgetReads } from "@/lib/last-read";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Logo, ScreenHeaderNav, ScreenTabBar, type NavCounts } from "@/components/main-nav";
import { SCREEN_QUERY } from "@/components/pantalla/header";
import { SCREEN_PATHS } from "@/lib/pantalla";
import { Paleta, PaletaBoton, useAbrirPaleta, useAtajoPaleta } from "@/components/paleta/paleta";
import { navItems } from "@/lib/compania";
import { paletaWords } from "@/lib/paleta";
import { listedProjects } from "@/lib/proyectos-visibles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ThemeChoices } from "@/components/theme-toggle";
import { api, screenApi } from "@/lib/api";
import { disablePush, enablePush, PushError, pushHint, pushStatus, type PushStatus } from "@/lib/push";
import { LiveProvider, useLive } from "@/lib/live";
import { Ico } from "@/components/noche-ico";
import { words } from "@/lib/i18n";
import { SHELL } from "@/lib/shell-words";

// The live pill (board Barra): a dot and its word; on a phone only the dot shows, the word stays for screen readers.
function LiveIndicator() {
  const { connected, online } = useLive();
  const w = words(SHELL);
  const label = !online ? w.offline : connected ? w.live : w.reconnecting;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="bi-live" role="status" data-live-state={!online ? "offline" : connected ? "live" : "reconnecting"}>
          <span aria-hidden className="bi-live-dot" />
          <span className="sr-only sm:not-sr-only">{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {!online
          ? w.offlineTip
          : connected ? w.liveTip : w.reconnectingTip}
      </TooltipContent>
    </Tooltip>
  );
}

// Shown under the header while the device has no network; the cached app still opens (board BarraSinConexion).
function OfflineBanner() {
  const { online } = useLive();
  const w = words(SHELL);
  if (online) return null;
  return (
    <div className="bi-banner sin-red" role="status">
      <Ico name="warn" size={15} />
      {w.offlineBanner}
    </div>
  );
}

// PLA-273: the device has a network but the live stream has been down a while (lib/live-stream.ts): the screen says
// what it shows may be old, and a reload is one click away. The stream keeps trying on its own meanwhile.
function StaleBanner() {
  const { online, stale } = useLive();
  const w = words(SHELL);
  if (!online || !stale) return null;
  return (
    <div className="bi-banner sin-vivo" role="status" data-live="stale">
      <Ico name="warn" size={15} />
      <span>{w.staleBanner}</span>
      <button type="button" className="bi-b sm" onClick={() => window.location.reload()} data-control="live-reload">
        {w.reload}
      </button>
    </div>
  );
}

// PLA-356: Claude signed out stops every run of every project: one notice here, with what to do, instead of the same
// failure on each idea. The server reads it from the runs, so it goes away by itself after the next one that works.
function SignedOutBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="bi-banner sin-vivo" role="status" data-banner="signed-out">
      <Ico name="warn" size={15} />
      <span>{words(SHELL).signedOut}</span>
    </div>
  );
}

// 2.12: "Avisarme cuando me toque" — web push for this device. The tap itself asks for permission
// (iOS only prompts for a gesture); the item keeps the menu open so the switch shows the result.
function PushSwitch() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const w = words(SHELL);
  useEffect(() => {
    void pushStatus().then(setStatus).catch(() => setStatus({ state: "unsupported", reason: "browser" }));
  }, []);
  const on = status?.state === "on";
  const usable = status?.state === "on" || status?.state === "off";
  async function toggle() {
    if (!usable || busy) return;
    setBusy(true);
    try {
      const next = on ? await disablePush() : await enablePush();
      setStatus(next);
      if (next.state === "on") toast(w.pushOn, { className: "bi-toast", icon: <Ico name="check" size={16} /> });
      else if (!on && next.state !== "off") toast.error(pushHint(next) ?? w.pushNotOn, { className: "bi-toast" });
    } catch (e) {
      toast.error(e instanceof PushError ? e.message : w.pushFailed, { className: "bi-toast" });
    } finally {
      setBusy(false);
    }
  }
  const hint = status ? pushHint(status) : null;
  return (
    <DropdownMenuItem
      onSelect={(e) => {
        e.preventDefault();
        void toggle();
      }}
      disabled={!usable || busy}
      className="flex-wrap"
    >
      <Ico name="info" size={15} />
      <span className="flex-1">{w.pushLabel}</span>
      <Switch checked={on} tabIndex={-1} aria-hidden className="pointer-events-none" />
      {hint && <span className="bi-menu-hint">{hint}</span>}
    </DropdownMenuItem>
  );
}

// PLA-I30-2: everything that is not one of the four destinations lives in this menu, on every width:
// agent tokens (the old key icon), Plania Light, push, theme and logout.
// PLA-I86-11, PLA-373: Bandeja, Progreso and Máquina live here too (the header is Proyectos · Te toca).
// The night look (board BarraMas): a floating sheet under the «…», icons in the soft ink, the theme as three pills.
function MoreMenu({ onLogout, counts }: { onLogout: () => void; counts: NavCounts }) {
  const navigate = useNavigate();
  const w = words(SHELL);
  const nav = new Map(navItems().map((x) => [x.to, x.label]));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="bi-ico" aria-label={w.more} data-control="mas">
          <Ico name="more" size={16} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={14} className="bi-menu">
        <DropdownMenuItem onSelect={() => navigate("/inbox")} data-menu="bandeja">
          <Ico name="chat" size={15} /> <span className="flex-1">{nav.get("/inbox")}</span>
          {counts.inbox > 0 && <b className="bi-n toca">{counts.inbox}</b>}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/progreso")} data-menu="progreso">
          <Ico name="bolt" size={15} /> {nav.get("/progreso")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/machine")} data-menu="maquina">
          <Ico name="gear" size={15} /> <span className="flex-1">{nav.get("/machine")}</span>
          {counts.chores > 0 && <b className="bi-n quieto">{counts.chores}</b>}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* AUDIT-5: the quality scoreboard is not one of the five destinations, so it lives here. */}
        <DropdownMenuItem onSelect={() => navigate("/calidad")}>
          <Ico name="flag" size={15} /> {w.quality}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/tokens")}>
          <Ico name="gear" size={15} /> {w.tokens}
        </DropdownMenuItem>
        {/* Plania Light: connect this Plania to the owner's own Light (src/light/settings.ts). */}
        <DropdownMenuItem onSelect={() => void navigate("/light")} data-menu="light">
          <Ico name="eye" size={15} /> {w.light}
        </DropdownMenuItem>
        <PushSwitch />
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{w.theme}</DropdownMenuLabel>
        <ThemeChoices pills />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onLogout}>
          <Ico name="undo" size={15} /> {w.logout}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // PLA-29: Compañía (/ceo) is the building itself: it runs edge to edge under the header, with no gutter or
  // max width around it. The phone keeps room for the tab bar.
  // PLA-I62: La corriente (Compañía) and Plomería (/machine) too.
  // PLA-I86-11: the new screen's three places too.
  const path = useLocation().pathname;
  const fullBleed = ["/ceo", "/machine"].includes(path) || path === SCREEN_PATHS.teToca;
  // Te toca's count in the nav: the same read its page shows.
  const screenRead = useQuery({ queryKey: SCREEN_QUERY, queryFn: screenApi.read, refetchInterval: 30_000, staleTime: 5_000 });
  const waiting = screenRead.data?.cards.length ?? 0;
  // The Bandeja badge and Máquina's quiet Limpieza count; live changes refresh them.
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: () => api.inbox(), staleTime: 15_000, refetchInterval: 60_000 });
  const counts = { inbox: inbox.data?.count ?? 0, chores: inbox.data?.chores ?? 0 };
  // ADR 0008: the Pedir palette, from every screen (⌘K / Ctrl+K, or the header's button). It exists once there is a
  // project to ask; its projects are Inicio's (the same cache), its screens Inicio and the main nav.
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const proyectos = useMemo(() => listedProjects(projects.data ?? []).map((p) => ({ slug: p.slug, title: p.title })), [projects.data]);
  const pantallas = useMemo(() => [{ to: "/", label: paletaWords().inicio }, ...navItems()], []);
  const [paleta, setPaleta] = useState(false);
  const abrirPaleta = useCallback(() => setPaleta(true), []);
  const hayPaleta = proyectos.length > 0;
  useAtajoPaleta(paleta, setPaleta, hayPaleta);
  useAbrirPaleta(setPaleta, hayPaleta);

  async function logout() {
    await api.logout();
    queryClient.clear();
    forgetReads(); // PLA-74
    navigate("/login", { replace: true });
  }

  return (
    <LiveProvider>
      <div className="bi-shell relative isolate min-h-svh overflow-x-clip">
        {/* In a home-screen app the page runs under the status bar and beside the notch: pad for both. */}
        <header className="bi-bar sticky top-0 z-10">
          <div className="bi-bar-in">
            <Logo />
            <span className="flex-1" />
            <ScreenHeaderNav waiting={waiting} />
            {/* PLA-373: there is no Pedir tab any more, so the palette button (⌘K) is the header's way to ask. */}
            {hayPaleta ? <PaletaBoton onAbrir={abrirPaleta} /> : null}
            {/* PLA-31: a page may put its own control here (Compañía's Asistente on Oficina). */}
            <div id="shell-actions" className="flex items-center empty:hidden" />
            <LiveIndicator />
            <MoreMenu onLogout={logout} counts={counts} />
          </div>
          <OfflineBanner />
          <StaleBanner />
          <SignedOutBanner show={!!inbox.data?.signed_out} />
        </header>
        <main
          data-full-bleed={fullBleed || undefined}
          className={
            fullBleed
              ? "pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-0"
              : "mx-auto max-w-[1480px] gutter pt-5 tiny:pt-2 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          }
        >
          <Outlet />
        </main>
        <ScreenTabBar waiting={waiting} />
        {hayPaleta ? <Paleta abierta={paleta} onAbierta={setPaleta} proyectos={proyectos} pantallas={pantallas} /> : null}
      </div>
    </LiveProvider>
  );
}
