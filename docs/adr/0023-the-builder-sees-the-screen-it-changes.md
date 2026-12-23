# 0023. The builder sees the screen it changes; a visual item closes with photos and never stops a step

Status: Accepted
Recorded: 2026-12-12 (PLA-I105; the owner asked for it the same day)

## Context

A builder's run got a worktree and nothing else: no running app, no browser, no stills. Everything that shows a
screen ran after `finish`, by someone else: El Probador's photo pass (`src/captures/probador.ts`), the QA lane's
captures and walk (`src/runner/qa.ts`). The builder wrote interface code it never saw.

On 12 Dec 2026 a build run on a step whose Done when named sizes in pixels tried to see its own work. It ran
`createdb` from the project's copy database; Claude Code's own permission mode refused the command (no Plania rule
did). From there every door was closed by design: `waive_check` on a visual item is not the builder's
(`WAIVE_VISUAL_FORBIDDEN`, PLA-I74-11), `finish` refuses open items (`CHECKS_OPEN`), and the photo pass only starts
after `finish`. The run asked the owner to accept the items unmeasured. The owner cannot judge pixels he was not
shown, and the step stood still.

Two more things were wrong around it. Any passing result ticked a visual item, so a type check could "prove" a
layout. And the step's page read «Este paso no cambia ninguna pantalla» whenever there were no photos, which on that
step was false.

What others do (the research is in the initiative's doc): coding agents are given a browser and their own preview
(Playwright MCP, Chrome DevTools MCP, Cursor's and Devin's browsers, Claude Code's preview), and the loop that works
is build, look, fix, look, inside the same run. Visual review by a second party stays, as a check on a delivery that
was already looked at, not as the first time anyone sees it.

## Decision

1. **`look` is a Plania tool for the builder** (`src/captures/look.ts`). It starts the app from the run's own
   worktree, uncommitted edits included, on a free port with a seeded throwaway copy of the app's database
   (`<db>_mira_<session>`), photographs each view at every size the project uses (`settings.capture.viewports`
   adds sizes to desktop and phone), and answers stills: a link and a local file per view and size. The copy is
   reused across calls and is gone when the run ends, after 20 idle minutes, or at the next server start
   (`endLooks`, `sweepLooks`, `reapLooks`). Plania makes the database, so no permission mode is in the way. A start
   that fails is the machine's: `LOOK_FAILED` with the step that failed, recorded as a `look.failed` event.
2. **The builder's run carries a browser** when the project has capture settings (`builderBrowser`,
   `src/runner/runner.ts`): the same server QA's walk uses, held to this machine's addresses by a hook
   (`scripts/look-browser-hook.mjs`). `look` answers the copy's address and, on request, a test sign-in that is
   valid only on that copy. Stills are the main path; the browser is for states behind a click.
3. **A visual item is ticked by photos** (`src/mcp/visual-proof.ts`). For a builder's run on a project with capture
   settings, only a `visual` or `live` result that carries a stored, clean still of this ticket at the result's
   commit ticks an item `isVisualCheck` matches. Anything else leaves it open (`VISUAL_NEEDS_PHOTO`).
4. **A visual item never stops a delivery.** On a delivery with a muestra, `finish` marks the visual items still
   open as waiting for photos (`checks.waiting_photos_at`) and moves the step to In review, provided the run looked
   or tried (`look.taken` or `look.failed`); a run that never called `look` is told to, which costs it one call.
   The photo pass settles them: a clean pass ticks them with a `visual` result of its own stills, a pass that sends
   the step back opens them again. A waiting item is not an open item anywhere (the move to In review, Aceptar, the
   merge poller, the audit).
5. **Never a question in place of photos.** A builder's `ask` that asks the owner to accept a visual item nobody
   looked at is refused (`ASK_VISUAL_UNSEEN`).
6. **The builder's clean stills are reused.** When the builder photographed every view and size of the delivered
   commit on a clean worktree, the photo pass uses those as its after side and does not start the delivery again.

## Consequences

- The first person to see a screen change is the one who can still fix it cheaply.
- A machine that cannot start a copy degrades the proof (Plania's photos after the delivery, as before), not the
  flow: no step waits on the owner for a picture.
- A look costs a heavy slot while the app starts (`inHeavySlot`), and one running app per builder run.
- `isVisualCheck` is a word match. An item it matches on a step that changes no screen (no muestra) ticks like any
  other, so a false match does not block.
- What was not built: the HTTP status and console errors of each view are not in the answer; a failed view carries
  its error text and the tail of the app's log.
- Migration 0102 adds `capture_stills.dirty`, the side `mira`, free viewport names, and `checks.waiting_photos_at`.
