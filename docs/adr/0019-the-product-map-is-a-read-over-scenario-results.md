# 0019. The product map is a read over scenario results, and a part is an initiative

Status: Accepted
Recorded: 2026-12-03 (PLA-I3-18)

## Context

Producto, the third place of the new screen, shows the owner his product as tiles with a colour and a count. The design
says the map is built from scenarios that pass and nobody types it. Plania had no notion of a «Parte»: behaviours
belong to tickets, tickets to initiatives, initiatives may point at a goal, and the brand lives in its own records.
The map must not become a second place where a colour can be set, and it must not leak the hidden checks.

## Decision

- **The map is derived on every read** (`productMap` in `src/screen/producto.ts`) from behaviours, scenarios, scenario
  results, saved walks and clips. No table, column, route or MCP tool stores or sets a part's colour, count or name. The
  only route is `GET /api/screen/producto`, behind the screen's cookie.
- **A part is an initiative, or a ticket with no initiative.** That is how the owner already groups a product's work,
  and its title is already in his words. A goal is a part over its linked initiatives' behaviours; the brand is a part
  with nothing that can prove it. Names pass through `mapLine` (no ticket key, branch or file path).
- **Green needs proof on the current code.** A behaviour is green only when a live scenario is proven by the world's
  proof rule and the passing new result's commit is the ticket branch's head as the poller last saw it. Red is a latest
  counting failure on the new version. Everything else is amber with a reason. Staleness uses only what is stored: the
  branch head, superseded scenarios and walks that need review. No new fact is invented.
- **What leaves the server is the owner's words, colours, reasons, counts and dates.** Steps, checks, notes, commits and
  walk steps are never read into the answer.
- **Search is pure logic in the page** over what was read, accents and case aside; no search engine.

## Consequences

- A behaviour can show in two tiles: its initiative's and its goal's. Counts are per tile.
- A merged ticket stays green while its branch head is the proven commit; once the head moves past it, it goes amber
  until a verifier records a fresh result. Code that moved on in the start branch after a merge is not tracked per
  behaviour, so a later change elsewhere does not turn an older part amber by itself.
- Goals and the brand stay amber until something stored can prove them. Twins (step 11) and the simulated users'
  number (step 19) are not part of this; the tile keeps a slot for that number.
