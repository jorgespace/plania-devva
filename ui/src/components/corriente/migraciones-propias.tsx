// PLA-I2-9: on Máquinas of Plania itself, the migrations agents wrote and the live database has not applied.
// Redesign (canvas Equipo y Máquinas, board MaqMigraciones): a chip of Máquinas' summary («3 migraciones esperan»)
// and a drawer, both only for Plania itself and only while something waits. Words in lib/migraciones-propias.ts.
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { migracionesView, type AgentMigrations } from "@/lib/migraciones-propias";
import { Cajon, Dot } from "./maquinas-partes";

export const useMigracionesPropias = (slug: string) => useQuery({ queryKey: ["migraciones-propias", slug], queryFn: () => api.selfMigrations(slug), staleTime: 30_000, refetchInterval: 60_000 });

export const MigracionesChip = ({ data, open, onOpen }: { data: AgentMigrations | null | undefined; open: boolean; onOpen: () => void }) => {
  const v = migracionesView(data);
  if (!v) return null;
  return (
    <button type="button" className={`mq-chip warn ${open ? "on" : ""}`} aria-expanded={open} onClick={onOpen} data-control="chip-migraciones">
      <Dot tone="warn" />
      {v.chip}
    </button>
  );
};

/** The drawer's body; nothing for any other project or when nothing waits. */
export const MigracionesPropiasView = ({ data }: { data: AgentMigrations | null | undefined }) => {
  const v = migracionesView(data);
  if (!v) return null;
  return (
    <div className="mq-mig" data-migraciones-propias>
      <h3 className="mq-sr">{v.title}</h3>
      <p className="mq-lead">{v.lead}</p>
      <div className="mq-list">
        {v.lines.map((l) => (
          <div key={l.key} className="mq-li">
            <span className="mq-lit">
              <b>{l.title}</b>
              <span className="mono">{l.detail}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="mq-how">
        <span>{v.howLabel}</span>
        <code>{v.howCmd}</code>
      </div>
    </div>
  );
};

export const MigracionesCajon = ({ data, onClose }: { data: AgentMigrations | null | undefined; onClose: () => void }) => {
  const v = migracionesView(data);
  if (!v) return null;
  return (
    <Cajon title={v.title} pill={["warn", v.pill]} sub={v.sub} onClose={onClose} data-drawer="shared:migraciones">
      <MigracionesPropiasView data={data} />
    </Cajon>
  );
};
