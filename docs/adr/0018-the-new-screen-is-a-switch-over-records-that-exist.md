# 0018. The owner's new screen is one switch, reads records that already exist, and «Parar todo» pauses the company

Status: Accepted
Recorded: 2026-12-03 (PLA-I3-17)

## Context

Plania 2 gives the owner three places (Pedir, Te toca, Producto) instead of Compañía's many views. Compañía must keep
working unchanged while the new screen is tried, and the new screen must not invent a second way to accept, publish or
delete anything. «Parar todo» has to stop work everywhere without one stopped thing landing while the rest stops.

## Decision

- **One switch on the owner's profile** (`owner_profile.screen`, null meaning Compañía). It is not a project setting
  (it is not about one product) and not a runner knob. Off is the default and changes nothing a page renders.
- **Te toca reads, it does not own.** Every card is built from a record an existing route already acts on: Compañía's
  decisions, the world's behaviours, the sketch rounds, the release events. Publicar opens Compañía's own sheet, and
  Deshacer opens Despliegue. The only new write routes are the switch, «Parar todo», and Borrar's name-and-code check
  in front of Aceptar's own action. No new MCP tool.
- **«Parar todo» is the company pause plus stops.** Pausing first means the sweeps that land things (auto-accept, levels,
  turns, the loop) skip; then every run, queued run, night mission and engine container is stopped and listed. The
  owner's own Aceptar is not blocked. A second press reports that nothing was working.
- **The screen keeps the three-behaviour cap and has no approve-all**, whatever the planner sent.
- **With the switch on, auto-accept leaves the fixed kinds to the owner.** It is tied to the switch so that turning it
  off restores the old behaviour exactly.

## Consequences

- The switch and the old screen can live side by side until Compañía is retired; nothing migrates.
- A card kind the screen does not know stays in Compañía and is counted, not lost.
- Deshacer depends on Despliegue knowing production's way back; when it does not, the card does not appear.
