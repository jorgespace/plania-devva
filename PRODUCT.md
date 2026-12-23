# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

A React single-page screen served by the Plania process on the owner's own machine, installable as a home-screen
app (PWA) and reached from the phone through Tailscale. Mobile is the same web screen, from 320 px up.

## Users

- **The owner.** One person who runs several products and has Claude Code agents build them. The plan belongs to
  them: they give the ideas, answer what only they can answer, approve plans, accept deliveries, merge and ship.
  Jorge is the first owner; the installers and the README are written so other owners can install Plania on their
  own computer.
- **Collaborators.** People working alongside the owner (contributors to a project, or to Plania itself) who read the
  screen to follow the work. They do not take the owner's decisions. How they sign in and what they may change is not
  decided yet: today the screen has a single owner password.
- **The agents** (product owner, Research, Artist, Taller, QA, Asistente and specialists) are users of the plan
  through MCP, not of the screen. The screen shows their work to the people above.

## Product Purpose

Plania keeps the plan for the owner's projects and runs the agents that work through it while the owner decides.
The loop: the owner gives an idea; the agents shape it, research it, design it, plan it and build it toward an MVP,
asking the owner questions along the way; every answer, approval, merge and release stays with the owner.

Success is the owner knowing, at a glance and from any device, where every project stands and what waits on them,
and acting on it in a tap, without having to manage the agents themselves.

## Positioning

The plan lives in Plania, on the owner's own machine, not in each product repo (ADR 0001, 0002): product repos
carry no agent files, and every run receives what it needs from Plania. Agents can build all the way to a delivery,
reviewed by QA in a fresh session and shown with before-and-after pictures, but they never merge, never ship and
never answer a human-only question. The owner's decisions are the product's centre, not an afterthought of an
agent dashboard.

## Operating Context

- **Desk and phone, equally.** The laptop is for La corriente, a project's board, Ajustes and deep reading; the phone
  (home-screen app and push notifications, "Avisarme cuando me toque") is for Te toca and Bandeja: answering
  questions, approving plans and accepting deliveries between other things.
- **Live.** Agent, CI and screen writes appear within a second over a server-sent event stream; the screen shows
  "En vivo" while connected and "Sin conexión" offline.
- **Daily rhythm.** A morning brief summarises every project before the owner's day; Hoy shows what changed since
  they last looked.
- **Where work happens.** Runs are headless `claude -p` sessions on the same machine; code lives in the owner's git
  repos and GitHub; test copies of an app start on the Mac from the sandbox branch or a delivery.
- Terms the screen uses (Te toca, Bandeja, La corriente, Compañía, Plomería, Taller, Asistente, Pedir, Ficha…) are
  defined in [GLOSSARY.md](GLOSSARY.md); which keep their Spanish form in English is in
  [docs/screen-words.md](docs/screen-words.md).

## Capabilities and Constraints

- Hono on Node, local Postgres, React 19 + Tailwind 4 + shadcn/ui on the screen. Runs on macOS, Linux and Windows
  as a user service.
- Nothing runs and nothing is spent until the owner presses resume; a new install starts paused.
- Owner-only settings (plan approval, auto-accept, the runner's limits, what goes first) can only be set from the
  owner's screen, never by an agent.
- Status and priority changes carry the version on screen; a concurrent agent change is never overwritten, and every
  change offers Undo for 8 seconds.
- Animations stop under the system's reduced-motion setting.
- Open: how collaborators access the screen and what, if anything, they may change.

## Brand Commitments

- **Owner decides, agents build.** The owner gives the idea; agents may ask about it and develop it toward an MVP,
  but answering, approving, merging and shipping are the owner's. The screen always makes clear what only the
  owner can do.
- **Plain words, two languages.** Every sentence the owner reads is plain Spanish by default, with an English twin
  (`defineWords` in `ui/src/lib/`). No ticket keys, branch names or the word sandbox in text meant for the screen
  ("la copia de prueba" instead).
- **Calm, nothing runs unasked.** The screen never pressures or rushes; work starts only when the owner says so, and
  what waits on them is presented one thing at a time (Te toca).
- Recorded in the README: Plania's copy may say it runs Claude Code, but its own name and logo never use Claude's or
  Anthropic's names or marks.
- The name is Plania; the mark is `ui/src/components/plania-mark.tsx`.

## Evidence on Hand

- Screen mockups: `docs/company-mockups/`, `docs/progress-mockups/`.
- Decisions: `docs/adr/`. Words: `GLOSSARY.md`, `docs/screen-words.md`. Release notes: `CHANGELOG.md`, Novedades.
- No testimonials, customers, pricing or licence exist yet (`LICENSE` is a placeholder). Do not invent them.

## Product Principles

1. **The owner's attention is the scarce resource.** Show what waits on them first, one decision at a time, each
   answerable in a tap.
2. **Never act for the owner.** Agents propose, build and ask; the screen never lets an agent's work look like the
   owner's decision, and never hides that something is waiting on them.
3. **Calm over urgency.** Live, but quiet: motion only where work is actually moving, nothing that nags.
4. **Plain words over system words.** Name things the way the owner thinks of them, in their language, never the
   way the database does.
5. **The same answers on the desk and the phone.** Anything the owner must decide can be decided from the phone.
