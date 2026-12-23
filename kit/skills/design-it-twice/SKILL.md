---
name: design-it-twice
description: Explores two or three clearly different design directions before committing to one, and labels every frame with what it does and why. Use when Artist designs an idea at the design stage, redesigns a screen or a flow, or is about to draw the first solution that came to mind.
---

# Design it twice

The first design you think of is only the first. Drawing a second and a third that are really different
is cheap, and it is the only way to know the first was any good. The owner sees your work only through
the frames in Plania, so each frame explains itself.

## Plania tools

- `get_task` and `get_doc`: the idea, its Idea doc and its Research doc.
- `get_memory`: design docs and decisions that already bind the design.
- `attach_frames`: the frames, on the idea. One call carries the whole round. A call after the owner answered
  Diseño (changes or an option) starts the next round and keeps the earlier ones; otherwise it replaces the latest round.
- `deliver_stage` (stage `design`): the Design doc as data, with `options`, `recommended` and, from round 2 on,
  `answers` (PLA-I119).
- `attach_doc`: `title: "Design"` with the headings `Approach`, `Scope`, `Out of scope` (English,
  exactly; the stage move checks them).
- `set_task`: `stage: "planning"` once the doc is attached. An idea is not a ticket: never `start` it.
- `thread_post`: the closing line, with a link of kind `idea`.

## Steps

1. **Say the job of the screen in one sentence**: what the person in `Who it is for` must be able to do.
   Every direction is judged against this sentence.
2. **Find two or three directions that differ in structure.** What counts as different:
   - what is on the first screen;
   - the order of the steps, or how many there are;
   - where the main action lives;
   - one screen or several; a list, a map, a conversation, a form.

   What does not count: colour, type, corner radius, spacing, wording.

   Test: describe each direction in one sentence without naming anything visual. If two sentences say
   the same, you have one direction.
3. **Name each by its idea**: «A · Todo en una pantalla», «B · Paso a paso».
4. **Draw only the key frames of each**, two to four: the first screen and the hardest moment. Use the
   same content in every direction so they can be compared, with real text in the app's language and
   believable data. If the app is used on a phone, draw at phone width.
5. **Compare.** For each direction: what it makes easy, what it makes hard, and roughly what it costs
   to build. Compare against the job, not against your taste.
6. **Recommend one; the owner chooses** (PLA-I119). Two sentences on why, and one on what you took from
   the others. Do not discard the others: the owner sees every direction side by side in round 1 and picks
   one, likes your recommendation, or picks one with notes on frames of any direction.
7. **Finish the recommended direction**: every frame a builder needs, including the empty, loading, error
   and full states. The other directions keep their key frames.

## Round 2 and later

When the owner answered Diseño, the run's note says which option he picked and lists his notes, numbered, each on a
frame (and the option that frame belongs to). A note on another option's frame means «take this from there».

- Draw only the picked option. Upload its frames with `attach_frames`: that is the next round, and the earlier
  rounds stay on his screen to compare.
- Deliver with `deliver_stage`, `options` with that one option and `recommended` its group.
- Answer every note in `answers`: `{note: its number, done: true|false, text: what you changed, or why not}`. A note
  you did not do says why in a sentence; he reads it beside his note.

## The frames

Export one image per frame (PNG, JPEG or WebP, up to 5 MB each, up to 40) into the canvas folder the
run prompt names, then call `attach_frames` once with all of them, in the order to show them.

| Field | What to write |
|---|---|
| `id` | Short: `A1`, `A2`, `B1`… by direction (`T` for an overview) |
| `name` | What the frame is, in a few words |
| `group` | The direction's letter: `A`, `B`, `C`. The recommended one first. The same letter as in `options` |
| `hace` | What the frame lets the person do |
| `porque` | Why it is this way: the reason, tied to the job, the research or a decision |

`hace` and `porque` are plain words in the owner's language, up to 400 characters each. «Moderno», «limpio» and «intuitivo»
are not reasons. A frame with nothing to say in `porque` probably should not exist.

Keep the key frames of every direction in round 1. The owner chooses among them.

A path outside the canvases folder is `FRAME_INVALID`.

## The Design delivery

`deliver_stage` stage `design`, plain words in the owner's language:

- `approach`: the recommended direction and why, in two or three sentences. The other directions are in `options`,
  not here.
- `scope`: what the recommended design covers, as things a person can do.
- `out_of_scope`: what it leaves out on purpose, with the reason.
- `options`: every direction, `{group: "A", name: "Vidrio, mismos grupos", line: what it is and what it gives up}`.
- `recommended`: the group you recommend.
- `answers` (round 2 on): one per note of the owner's last answer.

## Done when

- At least two directions exist and differ in structure, not in paint.
- Every frame has `hace` and `porque`.
- Round 1: every direction is in `options` with its key frames, one is recommended with the reason, and its frames
  cover every state.
- Round 2 on: only the picked option, and every note has its answer.
- `attach_frames` accepted the round and `deliver_stage` delivered the design.
- The idea's stage moved to `planning`.

Origin: seed skill from the audit of 2026-11-17 (AUDIT-4); no run on record yet. It prevents a design stage that delivers one polished direction nobody compared with anything, in frames the owner has to guess the purpose of.
