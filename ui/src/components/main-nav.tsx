// The header's nav: the logo (Inicio) and Proyectos · Te toca; on a phone the two move to a bottom tab bar, so the
// header never overflows at 390 px. PLA-373: this is the only screen; the old nav (Compañía · Bandeja · Progreso ·
// Máquina) and the «Pantalla nueva» switch are gone, and Bandeja, Progreso and Máquina live in the «…» menu.
// Presentational: the counts come in as props (test/compania-ui.test.ts renders it).
// The night look (canvas boards Barra and MovilBarra): pills in the bar, a count in its own colour beside the word, and
// on a phone a floating tab bar. Styles: barra-inicio.css (bi-).
import { Link, NavLink } from "react-router";
import { Cifra } from "@/components/home/cifra";
import { Ico, type IcoName } from "@/components/noche-ico";
import { PlaniaMark } from "@/components/plania-mark";
import { screenNav } from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";
import { words } from "@/lib/i18n";
import { SHELL } from "@/lib/shell-words";
import { cn } from "@/lib/utils";

export type NavCounts = { inbox: number; chores: number };


export const Logo = () => (
  <Link to="/" aria-label={words(SHELL).home} className="bi-logo" data-nav="logo">
    {/* PLA-370: the real mark, not the board's placeholder «P» tile. */}
    <PlaniaMark className="bi-p" />
    <b>Plania</b>
  </Link>
);


// PLA-I86-11, PLA-372, PLA-373: the header is Proyectos · Te toca (with its count); the logo still goes to Inicio.
const SCREEN_ICON: Record<"teToca" | "compania", IcoName> = { teToca: "inbox", compania: "folder" };

const ScreenBadge = ({ n, tab }: { n: number; tab?: boolean }) =>
  n > 0 ? (
    <b className={cn(tab ? "bi-tab-n" : "bi-n", "toca")} data-badge="te-toca">
      <Cifra value={n} />
    </b>
  ) : null;

export const ScreenHeaderNav = ({ waiting }: { waiting: number }) => {
  const nav = screenNav();
  const w = words(PANTALLA_WORDS);
  return (
    <nav aria-label={w.navAria} className="bi-nav hidden sm:flex" data-nav="screen">
      {nav.map(({ to, label, place }) => (
        <NavLink
          key={to}
          to={to}
          aria-label={place === "teToca" && waiting > 0 ? `${label}: ${w.teTocaCount(waiting)}` : undefined}
          className="bi-pill"
          data-nav-place={place}
        >
          {label}
          {place === "teToca" && <ScreenBadge n={waiting} />}
        </NavLink>
      ))}
    </nav>
  );
};

export const ScreenTabBar = ({ waiting }: { waiting: number }) => {
  const nav = screenNav();
  const w = words(PANTALLA_WORDS);
  return (
    <nav aria-label={w.navAria} data-nav="screen-tabs" className="bi-tabs sm:hidden">
      <ul className="grid grid-cols-2">
        {nav.map(({ to, label, place }) => (
          <li key={to}>
            <NavLink to={to} className="bi-tab">
              <Ico name={SCREEN_ICON[place]} size={18} />
              {label}
              {place === "teToca" && <ScreenBadge n={waiting} tab />}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
};
