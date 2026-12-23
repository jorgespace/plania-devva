# 0014. How much reaches the owner is a level per kind of work, and only he switches it

Status: Accepted; amended by PLA-I93-3 (2026-12-08): the third level, `on_failure` («Solo si falla»), went with El mundo, and two levels remain (docs/asking.md)
Recorded: 2026-12-04 (PLA-I86-10; fork PLA-I3-15)

## Context

Plania 2's design says the large factor in how fast a change lands is waiting on the owner. Plania 1 has project-wide
switches that let deliveries in without his Aceptar (`auto_accept`, `auto_accept_invisible`, and the default one review
per module, `velocidad.revision: por_modulo`). They are all-or-nothing per project, they do not ask for El mundo's
proof, and nothing records whether he had grounds to trust them. The pinned decision for Plania 2: an agent never
lands or publishes; Plania lands a change on the owner's Aceptar or under a level he switched on; payments, deleting
data, sign-in and releases always ask.

## Decision

- **Levels per kind of work**, `settings.asking.levels`: «Siempre» (`always`, the default), «Al final» (`at_end`),
  «Solo si falla» (`on_failure`). The kinds are one short fixed list in `src/asking/levels.ts`; a pure classifier,
  conservative for the four fixed kinds, says which kind a change is.
- **The four fixed kinds are «Siempre» on every path**: the parser, `set_project` from any caller, the owner's route,
  and the landing check, which ignores and reports a stored value below «Siempre» that got past the others.
- **The setting is owner-only.** An agent's `set_project` gets `INVALID_FILTER`, like `sealed` and `world`.
- **A lighter level is offered, never applied.** After ten clean deliveries of a kind the owner accepted on the screen,
  the screen's data carries an offer; a send-back withdraws it. Only his switch on the screen changes a level.
- **«Solo si falla» lands only with proof**, and only with the world on: El mundo's proof rule for every approved
  behaviour, a verifier's clip for each, nothing failing. The landing is Plania's server running Aceptar's own code
  path as the system actor, from the heartbeat tick, checking it again at the moment of landing. No MCP tool or agent
  route reaches it; a test walks all of them.
- **One in five such landings still reaches the owner by itself**, drawn by the server; the rest go to the day's reel.
- **The price of each check layer** (build, scenarios, verify, redo) is read per accepted change from the runs the store
  already records; a run whose usage was not recorded is counted as unknown, never estimated.

## Consequences

- With nothing set, every kind is «Siempre» and a delivery flows exactly as before; an existing store needs no data
  step. The older switches keep their behaviour: the levels add one way in and remove none. Folding them into the levels
  is left to the screen step, with the owner looking at both.
- «Al final» changes nothing yet beyond being the step before «Solo si falla»: what is asked before the build is not
  touched by this decision.
- The offer's count and the price are derived from domain events (Cimientos, PLA-I83), so changes accepted before those events
  existed are neither counted nor priced.

## Amendment (PLA-I108-6): «Al final» means the product owner approves each step

«Al final» changed nothing while «Solo si falla» existed beside it, and after PLA-I93-3 removed that level it was left
as a name: the owner accepted every step and then reviewed the module too. The decision now:

- **Under «Al final» the product owner approves each step and the owner approves the initiative once.** The step's
  approval is made by Plania's server in the product owner's name (`by: "po"`) when Done-when is all checked and the
  checks are green on the step's last commit. It is mechanical on purpose: a run per step would cost more minutes
  than the owner's own accept did. Running checks wait; failed or missing checks never approve.
- **The four fixed kinds and human-only questions still stop at the owner**, per step: a step is read from its own
  commits on the initiative's branch, so one risky file holds the step that touched it and no other.
- **The product owner's judgement is spent on two things only**, as real runs: a team question that is not
  human-only, and a step that failed twice. What it answered is shown to the owner at the end as «Lo que asumí».
- **One card at the end**: before and after, what was assumed, approve or ask for changes, and the way to Publicar.
  Publicar stays the owner's own act.
- **Never both.** Steps the owner accepted himself are not reviewed again as a module; steps that went in without
  him are reviewed once, together.
- **Every hold of the automatic accept is recorded on the step** and shown there.

Detail: `docs/asking.md`, section «Al final».
