# The new screen: Pedir, Te toca and Producto

Plania 2's owner screen (PLA-I3-17). It is one switch away from Compañía and changes nothing while that switch is off.
The decision behind its shape is [ADR 0018](adr/0018-the-new-screen-is-a-switch-over-records-that-exist.md).

## The switch

- Stored on the owner's profile: `owner_profile.screen`, `"compania"` or `"nueva"`. Null means `"compania"`, the default
  (`src/screen/setting.ts`). It is about the owner's own screen, so it is neither a project setting nor one of the
  runner's company knobs.
- Read and set with `GET` / `PUT /api/screen/setting` (cookie only: a Bearer token gets 403), and switched from the
  shell's «…» menu («Pantalla nueva»).
- **Off:** the router's home is Inicio, the nav is Compañía · Bandeja · Máquina, and `/pedir` and `/producto` redirect
  home. Every Compañía page renders exactly as before.
- **On:** the home (`/`) is Te toca, the nav is Te toca · Pedir · Producto · Compañía, and Bandeja and Máquina move into
  the «…» menu. `/te-toca` redirects to `/`.

## The header

`GET /api/screen` (`src/screen/read.ts`) returns the facts; the words are `ui/src/lib/pantalla.ts`.

- **Parar todo** (`POST /api/screen/stop`, `src/screen/stop-all.ts`), after he confirms:
  - pauses the company (`runner_settings.company_paused`), so the auto-accept sweep, level landing, the turn sweep and
    the loop land nothing until he resumes; his own Aceptar still works;
  - stops every starting or running run of every lane (work, consulta, sketch, QA…) through the runner's stop path,
    including runs this process does not hold (they get `stop_requested`);
  - marks every queued run stopped (reason «Parar todo»);
  - stops every active night mission (`stopMission`, end reason `owner`);
  - asks El motor to stop every container it has not already ended (when `PLANIA_MOTOR_DIR` is set);
  - lists all of it in plain Spanish: who was working on what, the queued steps, the missions, how many containers, and
    any «Pensarlo mejor» still finishing (those cannot be interrupted).
  A second press, with the company already paused and nothing live, says nothing was working. «Reanudar» unpauses.
- **The plan:** the window's and the week's use, and when the window comes back if it is at its limit.
- **Stuck or not:** «Nada atascado · revisado hace N s» from the turn watchdog's last pass (`lastTurnPass()` in
  `src/jobs/turns.ts`), or how many steps nobody is moving and whom they wait for.

## Pedir

La corriente's own Pedir bar, with Preguntar in it, sending through the request route that exists
(`POST /api/company/projects/:slug/ask`). From the phone he can add one screenshot and tap it to place up to six pins,
each with a note. The pins travel in the request's words (`requestWithPins`) and the picture is attached through the
request pictures route.

## Te toca

Every card comes from a record an existing route acts on. Kinds the screen does not show (a PO's plan, a lesson…) stay in
Compañía, and the place links there with their count.

| Card | From | Acts through |
|---|---|---|
| Antes de empezar | an open ticket's proposed behaviours (projects with the world on), its open sketch round, its latest «Qué va a pasar» | the world's behaviour routes (approve or retire one), the sketch round's keep route |
| Listo para ver | a finished delivery waiting for Aceptar that is none of the fixed kinds | `POST /api/company/decisions/:id` (`fusionar` or `aceptar`, `cambios`) |
| Siempre me pregunta | a delivery of a fixed kind (`src/asking/kinds.ts`: payments, deleting data, sign-in, releases) | the same decision route; deleting data goes through `POST /api/screen/delete/:id` first |
| Publicar | a release waiting | Compañía's own Publicar sheet (backup, SQL review, migration hold) |
| Deshacer | a release published in the last day that can be undone | Despliegue's environment, where the service's way back lives |
| Pensarlo mejor | «Pensarlo mejor»'s human-only question, two options at most | the decision route (`elegir`) |
| Question | any other question waiting for him, a failed night mission's among them | the decision route (`elegir` or `responder`) |

- **At most three behaviours** a card (`BEHAVIOURS_PER_CARD`); the rest is a count. Each proposed one has its own
  «Sí, así» and «Así no». There is no control that approves several. The planner's rule (kit) asks for three too,
  but `propose_behaviour` does not refuse a fourth, so the screen keeps the cap itself.
- **Publicar** shows the database warning when the release carries data changes, with how many, and whether it can be
  undone (`releaseUndo`): data changes never can; otherwise it can when production's service is one whose rollback
  restores the last version, or the environment has the owner's own rollback command. The facts come from the release's
  migrations and Despliegue's production environment (`undoFacts` in `src/screen/read.ts`). Plania does not roll back
  by itself: Deshacer shows only when the release can be undone, and it opens Despliegue.
- **Borrar** asks for the thing's name and a four-character code the card shows (`deleteCode`). The server checks
  both again before it calls Aceptar's own action.

## Auto-accept and the fixed kinds

With the switch on, auto-accept never takes a change of a fixed kind (payments, deleting data, sign-in, releases): the
delivery stays waiting as a «Siempre me pregunta» card. With it off, auto-accept works as before.

## Producto

A place in the nav with an honest empty state. The Producto map (a later step) replaces `ProductoPlace`
(`ui/src/components/pantalla/producto.tsx`) and keeps its name; the route, nav entry and header are in place.

## Words

All owner-facing words are in `ui/src/lib/pantalla-words.ts` (es and en) and built by `ui/src/lib/pantalla.ts`, tested
without a browser in `test/screen-words.test.ts`, which also checks that no ticket key or branch name reaches any of
them. The server side is `test/screen.test.ts`.
