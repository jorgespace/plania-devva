// PLA-I62-1: the company's header under the app bar: its global places and the live clock.
// PLA-I120-2: it says each thing once. The page's name is the app bar's, what waits on the owner is the count on «Te
// toca» (the headline's own count, lib/todos.ts), and Pedir is the bar at the foot, so no title, pill or button repeats
// them. On a phone «Te toca» is in the tab bar, so it leaves this row (compania-night.css).
import { Link } from "react-router";
import { headerClock, hrefOf, type View } from "@/lib/corriente";
import { HEADER_WORDS } from "@/lib/header-words";
import { words } from "@/lib/i18n";
import { CnIcon } from "./cn-icons";

export type HeadProps = {
  view: View | "plomeria" | null;
  /** Everything that waits on the owner, as the headline counts it. */
  waiting: number;
  now: number;
  /** On the Pedir page a button closes it (back to where he was). */
  closeTo?: string;
  /** What still waits on the owner in today's brief (open blockers and «te toca»). */
  briefToca?: number;
  /** The company is stopped: the live dot turns amber and says so. */
  paused?: boolean;
  /** The company is still loading or could not be read: no counts yet. */
  quiet?: boolean;
};

const Tab = ({ to, on, place, children }: { to: string; on: boolean; place?: string; children: React.ReactNode }) => (
  <Link className="cor-tab cn-pill" to={to} aria-current={on ? "page" : undefined} data-place={place}>
    {children}
  </Link>
);

export const Head = ({ view, waiting, now, closeTo, briefToca = 0, paused = false, quiet = false }: HeadProps) => {
  const w = words(HEADER_WORDS);
  return (
    <header className="cor-head cn-head" data-cor-head>
      <nav className="cor-head-left cn-nav" aria-label={w.company}>
        <Tab to={hrefOf({ view: "corriente" })} on={view === "corriente"}>
          {w.corriente}
        </Tab>
        <Tab to={hrefOf({ view: "tetoca" })} on={view === "tetoca"} place="tetoca">
          {w.tetoca}
          {!quiet && waiting > 0 && <span className="cor-count amber">{waiting}</span>}
        </Tab>
        {/* PLA-I63-5: the Morning brief; its count is what still waits on the owner in today's brief. */}
        <Tab to={hrefOf({ view: "brief" })} on={view === "brief"}>
          {w.brief}
          {!quiet && briefToca > 0 && <span className="cor-count amber">{briefToca}</span>}
        </Tab>
        <Tab to="/machine" on={view === "plomeria"}>
          {w.plomeria}
        </Tab>
      </nav>
      <div className="cor-head-right cn-right">
        <span className={`cor-clock cn-clock ${paused ? "stopped" : ""}`} data-clock>
          <span className="cn-dot" aria-hidden />
          <b>{paused ? w.stopped : w.live}</b>
          <span className="cn-time">{headerClock(now)}</span>
        </span>
        {closeTo && (
          <Link to={closeTo} className="cor-btn secondary" data-control="cerrar-pedir">
            <CnIcon name="x" size={15} />
            {w.close}
          </Link>
        )}
      </div>
    </header>
  );
};
