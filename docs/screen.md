# The screen (once «Pantalla nueva»)

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

PLA-I86-11, from PLA-I86-6's plan and mockup pass 1. Decision record: [ADR 0019](adr/0019-the-new-screen-is-a-switch-over-the-same-data.md).

## One screen (PLA-373)

PLA-373 made the new screen the only one and removed the switch from the header's «…» menu, along with the old nav
(Compañía · Bandeja · Progreso · Máquina) and the old phone tab bar. The screen no longer reads the setting:

- the header nav is Proyectos (the Compañía page, `/ceo`, whose own title is Proyectos too) · Te toca (with its count)
  (`ScreenHeaderNav`, `ScreenTabBar` on the phone); the palette button (⌘K) stays;
- Bandeja, Progreso and Máquina live in «…» (`data-menu`);
- `/te-toca` is always there. The Pedir page is gone: `/pedir` redirects to Proyectos' own Pedir (`/ceo?v=pedir`).

The server still keeps `owner_profile.screen` (migration 0091) and `GET|PUT /api/screen/setting`: auto-accept reads
it (`src/api/auto-accept.ts`, a delivery at «al final» gets the product bot's verdict when it is `'nueva'`). The screen
has no control that writes it any more, so it stays at whatever the owner last chose.

Before PLA-373: `null` or `'compania'` kept the old screen and `'nueva'` turned this one on, from the «…» menu.

## Todos (PLA-I120)

`/ceo` with no project is Todos: every project on one page. The header says each thing once: the places, the live light
and the clock. It has no page name, no «N te esperan» and no Pedir (the bar at the foot is the one).

- **Rows** (`ui/src/lib/todos.ts`, pure): one per project, one card per thing (`cosasOf`, the project list's own rule)
  on the stage where it stands. The kinds are `you` (amber, its one action), `agent` (violet), `late` (red), `ready`
  (a play that starts exactly that step, or puts it first) and `wait`. Things whose paths do not touch share a line. A
  busy row says «Ver N más», and never hides what waits on the owner or is being worked on.
- **The path**: a check per stage it went through, a ring per one it skipped: left out by its route, or passed with no
  stage doc (`stagesSkipped`, `src/api/stream-read.ts`). Work that came from no idea starts at Lista.
- **One count**: `todosOf().waiting` is every pending decision, plus every thing and missing goal with none. The headline,
  the header's «Te toca» and that page (`/ceo?v=tetoca`) read it. The app bar's Te toca (`/te-toca`, below) has its own.
- **Hecho hoy**: the server sends what landed in the last 26 h and the screen keeps the owner's own day.
- **Answers in place** (`responder.tsx`, `ancla.tsx`): a panel under the card, a sheet on a phone, with the calls Te toca
  makes. Deliveries still open where they are reviewed.
- **Stopped**: the headline and one «Reanudar la compañía»; nothing can be started, questions can be answered.

Styles: `ui/src/todos.css` (`tds-*`; `td-*` is the project's own list). Tests: `test/i120-todos.test.ts`.

## Te toca

`GET /api/screen` (`src/screen/read.ts`, `screenRead`) builds everything the owner must act on, across projects, every
time it is read. It keeps no copy:

| Pile | Cards | Acts through |
|---|---|---|
| Antes de empezar | «Qué va a pasar» and an open sketch round | the sketches routes |
| Listo para ver | deliveries of ordinary kinds | `POST /api/company/decisions/:id` |
| Siempre me pregunta | deliveries of a fixed kind (payments, deleting data, sign-in, releases), Publicar, Deshacer (a release in the last 24 h that can be undone), any other question | the decisions route; Borrar via `POST /api/screen/delete/:id` |

Each pile opens its top card. The rest are one-line peeks (`data-control="abrir"`).

- Deleting data asks for the change's name and a four-character code (`deleteCode`, the same on both sides) before
  Borrar; the server checks both.
- With the new screen on, auto-accept never takes a fixed kind (`src/api/auto-accept.ts`, `alwaysAsks`).
- A delivery card shows the delivery's proof from the same read Compañía's card uses (`ui/src/lib/pantalla-prueba.ts`):
  the before and after photos with «Ver antes y después», «Pruébala en vivo» when the test copy is up, and the test
  counts. A delivery counts as «releases» there only when it touches a deploy, workflow or release file
  (`deliveryFixed`), and says it changes how the app is published: its Aceptar only takes it into the test copy (PLA-271).
- An owner's request split into steps never has a card of its own: the step's card is the delivery, and accepting the
  last step closes the request (`src/mcp/order-steps.ts`, PLA-270).

The header shows the place's title, two quiet lines (the plan's usage and the watch line) and «Parar todo», the only red on these pages. A phone shows the plan's window alone in the header and the watch line at the foot of Te toca. The watch line is the last turn
sweep (`lastTurnPass` in `src/jobs/turns.ts`): when it last looked, and what nobody is working on.

## Parar todo

`POST /api/screen/stop` (`src/screen/stop-all.ts`) does four things, then answers one plain sentence per thing it
stopped:

- pauses the company, keeping the first pause time;
- stops live runs and ends queued ones;
- ends every «Pensarlo mejor» use still queued or running (`stopUses`, `src/runner/deliberate/use.ts`) and stops its
  live thinking runs (`stopThinking`). The use fails with reason `stopped`, asks the owner nothing and shows nothing.
  A run that finishes after the stop cannot turn it into a result.

It does not shut app copies. While paused, «Reanudar» (the white button) takes the place of «Parar todo» and an amber line says since when; what it stopped shows as a card under the header. Reanudar only lifts the pause:
it restarts no stopped mission and no stopped use.

## Pedir

La corriente's own `PedirBar`, plus one screenshot with up to six numbered pins, each with a note. The pins travel in
the request's own words (`requestWithPins`), shown as «Lo que le llega al equipo». The picture is attached through the
request pictures route.

## Files

`src/screen/`, `src/api/screen.ts`, `ui/src/pages/pantalla.tsx`, `ui/src/components/pantalla/`,
`ui/src/lib/pantalla.ts`, `ui/src/lib/pantalla-words.ts`, `ui/src/pantalla.css`. Tests: `test/screen.test.ts`,
`test/screen-words.test.ts`.
