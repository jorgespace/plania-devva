// PLA-I53-4: who is working on a floor now, read from the company card (GET /api/company). Pure, so tests load it
// with node:test.
//   obrasOf     who works now: the server's ahora list (src/api/etapa.ts, the same etapa the cards read), plus any
//               live run that list cannot show (a run with no ticket, or on a ticket whose stage is not a working
//               one), so a lit window is always named
//   seatOf      the one obra a teammate's window shows; the seat caption and the lit window read it (edificio.ts)
//   litOf       which seat stations light, and in what colour, from the same obras
import type { EtapaId, OrgMember, OrgProject } from "./api";
import { columnOf, toneOf, type StageTone, type StationId } from "./etapas";

// One piece of work someone is on this minute.
export type Obra = {
  // The ticket, null for a run that has none (an order the PO works through, say).
  key: string | null;
  title: string | null;
  // The ticket's stage; null for a run the server's ahora does not list.
  etapa: EtapaId | null;
  agent: string;
  role: string;
  since: string | null;
  // The station it lights (Por hacer, Taller, QA), null for a teammate who has none (Research, Artist…).
  station: StationId | null;
  tone: StageTone;
};

const STATION_OF_ROLE: Record<string, StationId> = { "product-owner": "por", po: "por", taller: "taller", qa: "qa" };

const newest = (a: { since: string | null }, b: { since: string | null }) => Date.parse(b.since ?? "0") - Date.parse(a.since ?? "0");

// Who on the team a holder is: the same agent, else the teammate of that role (a session's lease names its client,
// not the roster slug).
function memberOf(team: OrgMember[], h: { agent: string; role: string }): OrgMember | null {
  return team.find((m) => m.agent === h.agent) ?? team.find((m) => m.role === h.role) ?? null;
}

type Card = Pick<OrgProject, "team" | "ahora">;
export function obrasOf(p: Card, opts: { companyPaused?: boolean } = {}): Obra[] {
  if (opts.companyPaused) return [];
  const out: Obra[] = [];
  const taken = new Set<string>();
  for (const a of p.ahora ?? []) {
    if (!a.live || !a.holder) continue;
    const m = memberOf(p.team, a.holder);
    const agent = m?.agent ?? a.holder.agent;
    const e = { etapa: a.etapa, qa: a.qa, holder: a.holder, live: a.live, since: a.since, ci: null, reason: a.reason };
    out.push({ key: a.key, title: a.title, etapa: a.etapa, agent, role: m?.role ?? a.holder.role, since: a.since, station: columnOf(e), tone: toneOf(e) });
    taken.add(agent);
  }
  // A live run the list above does not name: its window is lit, so the line names it too.
  for (const m of p.team) {
    if (m.state !== "running" || taken.has(m.agent)) continue;
    if (m.now?.ticket && out.some((o) => o.key === m.now!.ticket)) continue;
    out.push({ key: m.now?.ticket ?? null, title: m.now?.title ?? null, etapa: null, agent: m.agent, role: m.role, since: m.now?.since ?? null, station: STATION_OF_ROLE[m.role] ?? null, tone: "now" });
  }
  return out.sort(newest);
}

export const seatOf = (m: Pick<OrgMember, "agent">, obras: Obra[]): Obra | null => obras.find((o) => o.agent === m.agent) ?? null;

// The seat stations' light: building and testing before fixing, as the board's own rule (etapas.ts litOf).
const LIT_ORDER: StageTone[] = ["now", "review", "owner"];
export function litOf(obras: Obra[]): Partial<Record<StationId, StageTone>> {
  const lit: Partial<Record<StationId, StageTone>> = {};
  for (const o of obras) {
    if (!o.station) continue;
    const had = lit[o.station];
    if (!had || LIT_ORDER.indexOf(o.tone) < LIT_ORDER.indexOf(had)) lit[o.station] = o.tone;
  }
  return lit;
}
