# 0018. The product map is a read over Plania's own scenario results, and a part is an initiative

Status: Superseded by PLA-I93 (the owner removed Producto and El mundo, 2026-12-08)
Recorded: 2026-12-04 (PLA-I86-7, from the fork's PLA-I3-18, its ADR 0019)

## Context

Producto, a place of the new screen, shows the owner his product as tiles with a colour and a count. The design says
the map is built from scenarios that pass and nobody types it. Plania had no notion of a «Parte»: behaviours belong to
tickets, tickets to initiatives, initiatives may point at a goal, and the brand lives in its own records. The map must
not become a second place where a colour can be set, and it must not leak the hidden checks. Since PLA-I84-2 only
Plania's own walled run of a check proves anything; a verifier's report is a note.

## Decision

- **The map is derived on every read** (`productMap` in `src/screen/producto.ts`) from behaviours, scenarios, scenario
  results, saved walks and clips. No table, column, route or MCP tool stores or sets a part's colour, count or name. The
  only route is `GET /api/screen/producto`, behind the screen's cookie.
- **Only Plania's own results count.** The map filters results with `isPlaniaResult` (`src/world/records.ts`), the
  same predicate In review's proof uses, so the two never disagree: a verifier's report, or a run that ended in an
  error, moves no colour. The tile's date is the last clip Plania took itself.
- **A part is an initiative, or a ticket with no initiative.** A goal is a part over its linked initiatives'
  behaviours; the brand is a part with nothing that can prove it. Names pass through `mapLine` (no ticket key, branch
  or file path).
- **Green needs proof on the current code.** A behaviour is green only when a live scenario is proven (latest Plania
  old result failed, latest new one passed) and that new result's commit is the ticket branch's head as the poller last
  saw it. When that head is not known the behaviour stays amber («no_head»), not green as in the fork. Red is a latest
  counting failure on the new version. Everything else is amber with a reason.
- **What leaves the server is the owner's words, colours, reasons, counts and dates.** Steps, checks, notes, commits and
  walk steps are never read into the answer.
- **Search is pure logic in the page** over what was read, accents and case aside.

## Consequences

- A behaviour can show in two tiles: its initiative's and its goal's. Counts are per tile.
- A merged ticket stays green while its branch head is the proven commit; once the head moves past it, it goes amber
  until Plania runs the check again.
- Goals and the brand stay amber until something stored can prove them. The tile keeps a slot for the simulated
  users' number (PLA-I86-8).
- The view is a component of its own (`ProductoMapa`); the new screen places it.

## Where it shows

`src/screen/producto.ts`, `src/api/producto.ts`, `isPlaniaResult` in `src/world/records.ts`, `ui/src/lib/producto.ts`,
`ui/src/lib/producto-words.ts`, `ui/src/components/pantalla/producto-mapa.tsx`, `test/producto.test.ts`,
`test/producto-words.test.ts`, [docs/product-map.md](../product-map.md).
