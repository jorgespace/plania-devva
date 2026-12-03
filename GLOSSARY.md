# Glossary

Plania's own words, as the README and the screen use them. One line each, with no implementation
detail. Spanish words are the ones the owner reads on screen; English words are the ones in the tools.
Which screen names keep their Spanish form in English is in [docs/screen-words.md](docs/screen-words.md).

## People and roles

| Word | Meaning |
|---|---|
| Owner (Jorge) | The person the plan belongs to. He decides, approves and ships; agents never do that for him. |
| Roster | The company's list of agents and people. |
| Product owner (PO) | The agent that shapes ideas, writes plans and proposes options for one project. |
| Research | The agent that investigates an idea before it is designed. |
| Artist | The agent that designs an idea and shows it in frames. |
| Taller | The builder: the agent that writes the code for a ticket and hands it over as a delivery. |
| QA | The agent that reviews a delivery in a session that did not see it being built. |
| Seguridad, Copy, Marketing, Data | Specialist agents a project can add to its team. |
| Asistente | The company's chief of staff: it answers the owner in the company thread and routes work across projects. |
| Function (planner, worker, verifier, tender) | The four seats a project can work with instead of the ten roles («Cuatro funciones»): the planner shapes and splits the work, the worker builds it, the verifier proves it without having seen the build, the tender does the scheduled upkeep. |
| Borrador (sketch) | One of up to three throwaway versions of an idea the owner asks for at once («Tres borradores»), built on a cheaper model in a copy that reaches no key, no real data and nothing that lands; he keeps one with pins and the others are thrown away. Risky work and work with no screen get «Qué va a pasar» instead: what changes, the worst case and how to undo it. See docs/sketches.md. |
| Qué va a pasar | What a risky change, or one with no screen, will do before it is built: what changes, the worst case and how to undo it. It is shown instead of sketches. |
| Gemelo (twin) | A stand-in for an outside service (payments, mail) that a sketch or a test could call instead of the real one. Not built: Plania 2 has only the place where one would plug in. |

## The plan

| Word | Meaning |
|---|---|
| Project | One product, with its own plan, team, rules and thread. |
| Goal | What a project is trying to achieve, and why. |
| Idea | A request still being shaped, not yet built. |
| Stage | Where an idea is: idea, research, design, planning, ready. It moves one step at a time. |
| Stage doc | The document a stage must produce before the idea can move on: Idea, Research, Design, Plan. |
| Frame | One picture of a design, with what it does and why. |
| Initiative | A larger piece of work made of several tickets, with one branch and one pull request. |
| Route | A project's open initiatives, in the order planned. |
| Leg | One initiative on the route. |
| Ticket | One piece of work a single session can finish. |
| Phase | A ticket that is a numbered step of an initiative. |
| Scope | What a ticket or initiative is, in words. |
| Done when (checks) | The list of things that must be true for a ticket to count as finished. |
| Check list | Three things the product owner asks QA to verify on every step of a leg. |
| Blocker | What a ticket waits on: another ticket, a deploy, a date, a number, or something the owner must do. |
| Decision | One line in the project's decision log. A pinned decision is one every session must keep. |
| Assumption | A decision an agent took on the owner's behalf, recorded so he can reverse it. |

## Asking and answering

| Word | Meaning |
|---|---|
| Pedido | Something the owner asks for on screen. |
| Pedir | The place where he asks. He chooses to shape it into an idea, to have it done now, or to ask a question. |
| Preguntar | Asking the product owner a question and getting an answer; it creates no idea and no ticket. |
| Order | A pedido as the agents see it: the ticket a plan answers. |
| Proposal | Options, or a plan, that a product owner puts to the owner as something he can answer with a tap. |
| Question | Something an agent asks the owner about a ticket; the ticket waits until he answers. |
| Human-only question | A question only the owner's own screen may answer. |
| Needs owner | The state of a ticket that waits on the owner's answer. |
| Bandeja | The inbox: the list of what waits on the owner. |
| Thread | The conversation where a project's agents report and the owner answers. The company thread is the Asistente's. |

## Building and delivering

| Word | Meaning |
|---|---|
| Run | One wake of one agent: a single headless session with a start, an end and a result. |
| Runner | The part of Plania that wakes agents and starts their runs. |
| Loop | The part of the runner that, on every pass, reads the plan and queues the runs it wants that no run is doing: a Ready ticket for its worker, an answer for whoever asked. It replaced the table of events that woke agents. |
| El motor | The program, separate from Plania, that starts and watches runs and the containers of sealed runs. Off until set up on the machine; without it runs start as before. |
| Claim (lease) | A session's timed hold on a ticket, so that nobody else works on it. |
| Heartbeat | Two things: how often an agent may be woken, and a session renewing its claim. |
| Handoff | Passing a claim to another session, with a note. |
| Workspace | The folder and branch where a run works on a ticket. |
| Sandbox | The branch where approved deliveries land before a release. On screen: «la copia de prueba». |
| Delivery (entrega) | A ticket's finished work, handed over for review with its evidence. |
| Evidence (result) | A record of what was run, on which commit, and what it showed. |
| Verify list | The project's own checks, which Plania runs on every delivery. |
| Muestra | What comes with a delivery that changes the screen: one sentence for the owner, the views it touched, and three ways to try it. |
| El Probador | Before-and-after pictures of a delivery, at desktop and phone width, with the changes marked. |
| Copia de prueba (test copy) | The app, started on the Mac from the sandbox branch or from a delivery, so it can be tried. |
| QA lane | What happens to a delivery before the owner sees it: the checks, the pictures, the review. |
| Corrida sellada (sealed run) | A run inside a container built from the product's image, started by El motor. The QA lane's review is the verifier; only verifiers see the hidden scenarios. |
| El mundo (the world) | Per change, when the owner turns it on for a product: a preview of the app before and after the change, a data copy filled with invented people, and hidden scenarios. |
| Comportamiento (behaviour) | What a change must do, in the owner's own words: «Cuando yo…, veo…». Only the owner approves one. |
| Escenario oculto (hidden scenario) | A test the verifier writes from an approved behaviour before the build starts: steps and one fixed check. The builder never reads it; it learns only which behaviour failed. It proves the change when it fails on the version before the change and passes after. |
| Video de prueba (proof clip) | A clip under 30 seconds per behaviour, recorded by the verifier, never the run that built the change: the version before the change failing on the left, the change passing on the right, the owner's words as caption. Shown on the delivery card. |
| Recorrido (walk) | The owner's own use of a change's preview, recorded by Plania as intent (what he pressed, typed and saw, by name, never a password). «Así está bien» makes it the behaviour's scenario. A verifier replays it; one that no longer replays is «sin revisar» until repaired, and every repair is shown. |
| Cuándo me pregunta (asking levels) | Per kind of work, how much reaches the owner: «Siempre», «Al final» or «Solo si falla». Payments, deleting data, signing in and publishing are always «Siempre». A kind is offered a lighter level after ten deliveries he accepted without changes; only he switches it. Under «Solo si falla» Plania lands a proven change itself; one in five still reaches him, the rest go to the day's reel. |
| Pensarlo mejor (think it through) | For a step that cannot be undone: two or three drafts written apart, each from a different side, one critic and one judge with a written rubric. The owner gets at most two options, each with its worst case, as a question only he answers; never the drafts. Only for work at «Siempre»; five runs a use, three uses a week. |
| Turno de noche (night shift) | Approved changes worked overnight as missions, inside the share of the weekly plan the owner gives each product. A mission works, checks with a run that never saw the build, and starts over clean until every behaviour passes or its budget ends. Nothing is published at night; a mission that fails lands nothing and leaves one card. |
| Mantenimiento (upkeep) | The tender's scheduled pass, off until its seat has a cadence and only on the four functions: refresh twins, find documents that went untrue, find areas that break often. It proposes each fix as an ordinary ticket and never builds, judges or lands it. See docs/maintenance.md. |
| Arreglo de orden (tidy-up) | A change that leaves behaviour as it is, proposed by the tender as an ordinary debt ticket. It goes through the same scenarios, verifier and landing rules as any change. |
| Devuelta (returned) | A delivery sent back to Taller, by QA or by the owner's «Pedir cambios». |
| Retro | A look at a returned delivery that proposes at most one fix so it does not happen again. |
| Release | The step that takes what is in sandbox to production. Only the owner ships it. |
| Lanzar | Shipping a release from the screen. |
| Footprint | Something an agent left running or stored on the Mac, registered with how to remove it. |

## What agents know

| Word | Meaning |
|---|---|
| Role prompt | The text that tells an agent who it is and what it may never do. |
| Skill | A procedure an agent follows for one kind of work, loaded only when that work comes up. |
| Kit | The role prompt and the skills a run was given. Also the folder in this repo that holds them. |
| Pack | The older name and form of a skill: one document handed to the roles that carry it. |
| Prueba de prompts (prompt trial) | `pnpm kit-trial`: one change to one kit file, run on the replay set's real misses ten times with it and ten without. Proven only at 10 of 10 with and at most 4 of 10 without; a person merges. |
| Replay case (prompt) | A real miss of an agent kept in `replay/cases`: what it was asked, what it did wrong, what right looks like, a check a script runs and the ticket it came from. |
| Project context | Three short notes per project: its words, its commands, and where things live. |
| Protocol | The order of work every agent follows, served by Plania itself. |
| Rules | A project's own additions to the protocol. |

## The screen

| Word | Meaning |
|---|---|
| Inicio | The home screen: every project at a glance, what waits on the owner, what the Mac is running. |
| Compañía | The company screen: Corriente, Te toca, Asistente, Brief and Pedir in its header, and each project's tabs. |
| Corriente | Compañía's first view: every project's work as a stream, by stage. Older text calls it La corriente. |
| Te toca | Everything that cannot go on until the owner acts, across all projects, one card at a time: questions, proposals and steps only he can take. With the new screen on, it is also a page of its own, in three kinds of card; the home stays Inicio. See docs/screen.md. |
| Pantalla nueva (the new screen) | The one switch, in the «…» menu, that puts Te toca, Pedir and Producto in the nav; the home stays Inicio. Off by default: then every page is as it was. See docs/screen.md. |
| Parar todo | The new screen's one button that stops every run, queued step, night mission and container, pauses the company and lists what it stopped. |
| Antes de empezar | Te toca's card before work starts: at most three behaviours, each decided on its own, with «Qué va a pasar» and the sketches. |
| Listo para ver | Te toca's card for a finished change: its proof clip, Aceptar and Pedir cambios. |
| Siempre me pregunta | Te toca's card for what always waits on him: payments, deleting data, sign-in and releases (Publicar, Deshacer, Borrar), and «Pensarlo mejor»'s questions. |
| Producto (el mapa) | The new screen's map of a product: one tile per Parte, built on every read from scenarios that pass. Nobody types it. See docs/screen.md. |
| Usuarios simulados (simulated users) | A goal in the owner's words, the part it belongs to and the steps it may take. On nights with plan left over after missions, one walks the local test copy with a single tool to report. Their number shows on the part's tile («7 de 10 personas lo logran»); it is never proof and never changes a colour. |
| Parte | One tile of the map: an initiative (or a ticket with none) whose approved behaviours it shows, named by its own title. A goal and the project's Marca are parts too. |
| Funciona / Sin revisar / Se rompió | A part's or a behaviour's colour on the map: green when its proof passes on the code its branch is at, red when its last test failed, amber for everything else. |
| Piso (floor) | One project's level in the company view. |
| Lane | One row of the board per open initiative, always with the same five columns. |
| Sueltos | The lane for tickets that belong to no initiative. |
| Hoy | What changed since the owner last looked. |
| Orden | The project's audit on screen: what is out of place, and who can fix it. |
| Máquina | What agents have running and stored on the Mac. |
| Motores | Where the owner sets which model and effort each agent's runs use, and how many run at once. |
| Morning brief | A daily summary of every project, prepared before the owner starts his day. |
| Headline | One line on where a project stands. |
| Readiness | Whether a project can be picked up right now: ready, caution, blocked, or nothing to resume. |
| Digest | What changed since a given moment, per project. |
| Buzón | The first stop of Corriente: where a pedido lands before anyone shapes it. |
| Plomería | The machine's plumbing on one page: whether the company runs, the plan's brake, what the models spent, the switches per project, the last runs, the language. |
| Docs del proyecto | A project's own docs, in Ajustes: the three context notes every run reads, and the library the team looks up. Archivo, which listed every doc, is gone (PLA-135). |
| Todo | A project's first tab: one list of its work, by stage. It replaced the Tablero, Ahora, Pedidos, Ideas and Diseño tabs. |
| Hecho | A project's tab of what was finished. |
| Equipo | A project's tab of its seats and teams; Motores sits behind it. |
| Marca | A project's tab for its logo and icon files. |
| Despliegue | A project's tab for how its code reaches people: repo and branches, commits, tests, environments, keys, and the release and branch settings that left Ajustes › Avanzado (PLA-133). It was called Camino; the code still says camino. |
| Ajustes | A project's settings tab: where the code is, how the app starts, QA's list, Docs del proyecto, and a closed «Avanzado» section. |
| Tablero | The switchboard of apps on Máquinas. A project's list used to be its Tablero; it is Todo now. |
| Ficha | The card of one thing (pedido, idea, initiative, ticket) with everything about it, opened from any list. |
| Máquinas | A project's services on the Mac: how its app starts, what is running, the test copies. |
| Novedades | The page with the notes of the last Plania update. |
| Calidad | The quality scoreboard: how runs ended, what QA returned, how long things took. |
| Aceptar | The owner's click that merges a delivery into the test copy. |
| Pedir cambios | The owner's click that sends a delivery back to Taller with what to change. |
| Delegada | The badge on an answer the Plania bot recorded for the owner, quoting the owner's message. |
