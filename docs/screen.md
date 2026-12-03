# The new screen: Pedir, Te toca and Producto

Plania 2's owner screen (PLA-I3-17). It is one switch away from Compañía and changes nothing while that switch is off.
The decision behind its shape is [ADR 0018](adr/0018-the-new-screen-is-a-switch-over-records-that-exist.md).

## The switch

- Stored on the owner's profile: `owner_profile.screen`, `"compania"` or `"nueva"`. Null means `"compania"`, the default
  (`src/screen/setting.ts`). It is about the owner's own screen, so it is neither a project setting nor one of the
  runner's company knobs.
- Read and set with `GET` / `PUT /api/screen/setting` (cookie only: a Bearer token gets 403), and switched from the
  shell's «…» menu («Pantalla nueva»).
- **Off:** the nav is Compañía · Bandeja · Máquina, and `/te-toca`, `/pedir` and `/producto` redirect home. Every
  Compañía page renders exactly as before.
- **On:** the nav is Te toca (`/te-toca`) · Pedir · Producto · Compañía, and Bandeja and Máquina move into the «…» menu.
- **Either way the home (`/`) is Inicio**, reached from the logo. The owner asked for this on 2026-12-03: Te toca is a
  page of its own and does not take Inicio's place.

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

- **At most three behaviours** a card (`BEHAVIOURS_PER_CARD`); the rest is a count. The card shows the batch of three
  that holds the first one still waiting, so the counted ones show once the shown ones are decided. Each proposed one has its own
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

## Producto: the map (PLA-I3-18)

The map of each product, one tile per part. It is a read, never a record: `GET /api/screen/producto`
(`productMap` in `src/screen/producto.ts`, cookie only like every screen route) derives it on every call from the
behaviours, scenarios, results, saved walks and clips the world already stores. There is no table, column, route or
MCP tool that sets a part's colour, count or name. The decision is
[ADR 0019](adr/0019-the-product-map-is-a-read-over-scenario-results.md).

**Which projects.** Those with the world on (`settings.world.on`). Approved behaviours exist nowhere else.

**What a part is.**

| Part | Holds | Name |
|---|---|---|
| An initiative | The approved behaviours of its tickets (and its own) | The initiative's own title |
| A ticket with no initiative | Its approved behaviours | The ticket's own title |
| A goal (not dropped) | The behaviours of the initiatives linked to it (`tasks.goal_id`) | The goal's title |
| Marca | Nothing: no test checks the brand yet | «Marca», shown when the project has an active logo |

Names are what the owner wrote, passed through `mapLine` (`ui/src/lib/producto.ts`): `ownerLine` takes ticket keys and
branch names out, and file paths go too. Behaviours of a ticket or initiative that is Won't do, proposed ones and
retired ones are not on the map.

**A behaviour's colour, from results only** (`behaviourOnMap`). Its live scenarios are those no saved walk superseded;
each counts only the results the walk rules count (`countingResults`: a walk-made scenario counts results since its
steps last changed).

- **Se rompió (red)** when a live scenario's latest counting result on the new version failed.
- **Funciona (green)** when a live scenario is proven (`proofOf`: its latest old result failed and its latest new one
  passed) and that new result's commit is the head of the ticket's branch as the poller last saw it (`branches`), or
  the head is unknown.
- **Sin revisar (amber)** otherwise, with the reason the detail shows: no scenario, no result yet, not proof (it passes
  on the old version too, or has no old result), stale (proven on a commit the branch has moved past), or the owner's
  walk needs review. A behaviour with no passing scenario is never green.

Twins do not exist (step 11 was dropped), so «a twin not compared» makes nothing amber yet.

**A part's tile.** Its colour is its worst behaviour's (amber with none). Its count is green of approved («38 de 40»;
«Sin pruebas todavía» with none). Its date is its behaviours' latest clip. A goal with no linked behaviour and the
brand are always amber «sin revisar», never green: nothing stored can prove them. Below them, the simulated users' number (`people` in
`TileView`): «7 de 10 personas lo logran», empty until one of the part's simulated users has walked. It is never proof
and never changes the colour ([maintenance.md](maintenance.md)).

**Opening a part** lists only its red and amber behaviours, red first, in the owner's words with why each is there,
and what changed in the last seven days (`behaviourChanges`): behaviours approved, proven (a first pass on the new
version after an old failure), broken (a pass, then a failure) or fixed (a failure, then a pass). Green behaviours are
only the count. The detail ends with «Copia de prueba».

**The check itself is never shown.** The route's JSON carries the owner's words, colours, reasons, counts and dates,
never a scenario's steps, check, result notes, commits or a walk's steps. `test/producto.test.ts` puts a marker in all
of those and checks it never reaches the route.

**Search** runs in the page over what was read (`matchPart`): every word of the query must appear in the part's name or
its behaviours' texts, accents and case aside. A match inside a green behaviour shows on the tile as «Dice: …».

**«Copia de prueba»** opens the way Máquinas opens it (`copiaLink`): the product's test copy (Máquinas' «inicio» copy,
the app from the branch where accepted work lands) at its own address when it answers, else a link to the project's
Máquinas door where the owner turns it on. The map starts nothing.

**Look.** Mobile first: one column of tiles on a phone, two from 480px, three from 720px, the search box above them.
`ProductoPlace` (`ui/src/components/pantalla/producto.tsx`) replaced the empty place, behind the same switch.

## Words

All owner-facing words are in `ui/src/lib/pantalla-words.ts` (es and en) and built by `ui/src/lib/pantalla.ts`, tested
without a browser in `test/screen-words.test.ts`, which also checks that no ticket key or branch name reaches any of
them. The server side is `test/screen.test.ts`. Producto's words are `ui/src/lib/producto-words.ts`, built by
`ui/src/lib/producto.ts` and tested in `test/producto-words.test.ts` (no key, branch or file path in any string, both
languages); its route is tested in `test/producto.test.ts`.
