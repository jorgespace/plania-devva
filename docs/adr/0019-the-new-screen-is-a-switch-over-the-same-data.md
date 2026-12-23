# 0019. The new screen is a switch over the same data, and «Parar todo» is one route

Status: Accepted; amended by PLA-I93 (2026-12-08): Producto, the map, was removed; the new screen keeps Te toca and Pedir.
Recorded: 2026-12-04 (PLA-I86-11, from PLA-I86-6's plan and mockup pass 1)

## Context

Plania 2 draws the owner's screen as three places (Te toca, Pedir, Producto) with a stop button in the header.
Compañía, Inicio and the rest must keep working for anyone who does not want the change, and the owner must be
able to go back with one click. Te toca shows decisions that already exist elsewhere (deliveries, questions,
publishing, El mundo's behaviours, sketch rounds).

## Decision

- **One company-wide setting**, `owner_profile.screen` (`null` = Compañía, `'nueva'`), migration 0091. It is
  written only by the owner's cookie (`PUT /api/screen/setting`); a Bearer is refused. With it off, nothing in the
  shell changes and `/te-toca`, `/pedir`, `/producto` go home.
- **Te toca is a read, not a store.** `GET /api/screen` builds its cards from the decisions read, El mundo's
  behaviours and the open sketch rounds every time; it keeps no copy. Every card acts through the route that already
  exists for that decision, so the old screens and the new one never disagree.
- **«Parar todo» is one route** (`POST /api/screen/stop`): it pauses the company (keeping the first pause time),
  stops live runs, ends queued ones, stops the night missions at work as the owner's (final) and releases the
  caffeinate hold, ends every «Pensarlo mejor» use as stopped with its thinking runs, and answers in plain sentences who
  was doing what. It does not shut app copies. «Reanudar» only lifts the pause.
- **With the new screen on, auto-accept never takes a change of a fixed kind** (payments, deleting data, sign-in,
  releases): it always asks. Deleting data asks for the change's name and a short code before Borrar.
- **Producto's body is a slot** (`data-producto-slot`) that scrolls PLA-I86-7's map (ADR 0018).

## Consequences

- Turning the screen on or off loses nothing; the same decisions show in Compañía.
- A new kind of decision reaches Te toca only by being added to `src/screen/read.ts`.
