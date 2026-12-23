---
name: Plania
description: The owner's plan server, drawn as a company building at night, where a window lights only where real work is happening.
colors:
  night-ground: "#0f1118"
  night-card: "#161926"
  night-sunken: "#131521"
  night-line: "rgb(255 255 255 / 0.08)"
  night-ink: "#eef0f6"
  night-muted: "#a3a9bd"
  day-ground: "#f3f5f9"
  day-card: "#ffffff"
  day-ink: "#141822"
  day-muted: "#5a6072"
  day-line: "#dfe2ea"
  status-done: "#3ddc97"
  status-now: "#ffc145"
  status-review: "#b094ff"
  status-ready: "#5ec8ff"
  status-blocked: "#ff6b8a"
  status-owner: "#ff9f43"
  status-pending: "#4a5068"
  status-idle: "#8d94aa"
  lit-window: "#ffd98a"
  sky-top: "#0b0e1c"
  sky-mid: "#111631"
  brand-from: "#5B6CFF"
  brand-to: "#9B3BE0"
  stream-ground: "#050507"
  stream-surface: "#0c0c10"
  stream-raised: "#121218"
  stream-ink: "#f4f4f6"
  stream-body: "#c9c9d2"
  stream-muted: "#9a9aa6"
  stream-violet: "#8b5cf6"
  stream-violet-soft: "#a78bfa"
  stream-amber: "#ffb454"
  stream-green: "#6ee7a0"
  stream-red: "#ff7a7a"
typography:
  display:
    fontFamily: "'Bricolage Grotesque Variable', 'Geist Variable', sans-serif"
    fontSize: "2.75rem"
    fontWeight: 900
    lineHeight: 0.95
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "'Bricolage Grotesque Variable', 'Geist Variable', sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  title:
    fontFamily: "'Bricolage Grotesque Variable', 'Geist Variable', sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'Geist Variable', 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "10.5px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.12em"
  voice:
    fontFamily: "'Instrument Serif', Georgia, 'Times New Roman', serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1.3
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  2xl: "18px"
  pill: "9999px"
spacing:
  gutter-phone: "16px"
  gutter-desk: "32px"
  header: "48px"
  touch: "40px"
  touch-stream: "44px"
  content-max: "1480px"
components:
  button-primary:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.night-ground}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-outline:
    backgroundColor: "{colors.night-ground}"
    textColor: "{colors.night-ink}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-ghost:
    textColor: "{colors.night-ink}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  stream-button-primary:
    backgroundColor: "{colors.stream-ink}"
    textColor: "{colors.stream-ground}"
    rounded: "{rounded.lg}"
    padding: "0 22px"
    height: "44px"
  stream-button-secondary:
    textColor: "{colors.stream-ink}"
    rounded: "{rounded.lg}"
    padding: "0 18px"
    height: "44px"
  card:
    backgroundColor: "{colors.night-card}"
    textColor: "{colors.night-ink}"
    rounded: "{rounded.xl}"
    padding: "16px"
  input:
    textColor: "{colors.night-ink}"
    rounded: "{rounded.lg}"
    padding: "4px 10px"
    height: "32px"
  ticket-card:
    backgroundColor: "#1c2030"
    textColor: "{colors.night-ink}"
    rounded: "{rounded.lg}"
    padding: "5px 7px 6px"
---

# Design System: Plania

## Overview

**Creative North Star: "The Night Building"**

Plania is a company seen from across the street at night. Every project is a floor, every agent a window, and a
window lights only while its run is live. The owner reads the building the way you read a city skyline: dark where
nothing happens, warm where work is done, one orange light where it is their turn. Nothing moves to look busy. Motion
and glow are reserved for work that is actually moving and for the one move that waits on the owner.

The system has two rooms, on purpose. **The app shell** (Inicio, a project's page, Bandeja, Ajustes) is a blue-black
navy with six status lights and a full light theme ("Claro") beside the default dark ("Noche"). **La corriente and
Compañía** are a near-black room of their own, scoped under `.cor`, with one violet light for live work and amber
only for what waits on the owner. The city on Inicio and the building in Compañía stay night in both themes: they
carry the dark tokens themselves.

Controls are soft and tactile: rounded, gently lifting on a real hover, sized for a thumb on coarse pointers, so the
screen feels like an app on the phone as much as a page on the desk.

**Key Characteristics:**
- Dark by default; light is a full theme, never an afterthought, except the night scenes, which stay night.
- Colour means state. A status colour on screen always says where a piece of work is.
- One thing breathes at a time: the owner's next move.
- Rounded, tactile controls with a hover lift only where hover is real.
- A display grotesque for names and numbers, Geist for reading, Geist Mono for small uppercase eyebrows, and one
  italic serif line as the screen's voice.

## Colors

A blue-black night with status lights in it, and a second, blacker room lit in violet.

### Primary
- **Ink on Night** (`night-ink`): the primary action and the main text in dark. The primary button is ink-filled on
  the night ground, not a brand colour.
- **Plania Gradient** (`brand-from` → `brand-to`, blue-violet to purple): the mark only (a bar and three pills,
  `ui/src/components/plania-mark.tsx`). Project marks use their own two-stop gradients the same way.

### Secondary: the status lights
Each has a dark-theme fill (the tokens) and, in light, a darker fill plus an `--ink-*` twin for text at 4.5:1.
- **Done Green** (`status-done`): finished work; the "En vivo" dot.
- **Now Amber** (`status-now`): in progress; the one breathing card and the current station.
- **Review Lilac** (`status-review`): in review, merged, released.
- **Ready Sky** (`status-ready`): ready, next up.
- **Blocked Rose** (`status-blocked`): blocked by something other than a ticket.
- **Owner Orange** (`status-owner`): needs owner, Te toca. The colour of the owner's turn.
- **Pending Slate** and **Idle Grey** (`status-pending`, `status-idle`): not started, nothing live.

### Tertiary: the night scenes and the stream
- **Lit Window** (`lit-window`): a done window in the city: warm, glowing, not green.
- **Night Sky** (`sky-top` → `sky-mid`): the city and building backdrop, in both themes.
- **Stream Violet** (`stream-violet`, `stream-violet-soft`): La corriente's one light for live work; also its focus ring.
- **Stream Amber** (`stream-amber`): in La corriente, only what waits on the owner.
- **Stream Green / Red** (`stream-green`, `stream-red`): done and failed, sparingly.

### Neutral
- **Night Ground / Card / Sunken** (`night-ground`, `night-card`, `night-sunken`): page, raised surface, inset well.
- **Night Muted** (`night-muted`): secondary text in dark. **Night Line** (`night-line`): hairlines.
- **Day Ground / Card / Ink / Muted / Line**: the light theme's equivalents.
- **Stream Ground → Raised** (`stream-ground`, `stream-surface`, `stream-raised`) with **Stream Ink / Body / Muted**:
  La corriente's near-black ladder and its three text greys.

### Named Rules
**The Lit Window Rule.** A status colour appears only where a piece of work is in that state. Never use one as
decoration, a section tint or a brand accent.

**The Owner's Light Rule.** Orange (`status-owner`, `stream-amber` in La corriente) is the owner's turn and nothing
else. If two things on a screen are orange, both must be waiting on the owner.

**The Two Rooms Rule.** La corriente's tokens (`--cor-*`) stay inside `.cor` and its portals; the app shell's tokens
stay outside. Don't mix violet into the shell or the six status lights into the stream.

## Typography

**Display Font:** Bricolage Grotesque Variable (with Geist)
**Body Font:** Geist Variable (with Helvetica Neue, Arial)
**Label/Mono Font:** Geist Mono (with SF Mono, Menlo)
**Voice:** Instrument Serif italic (with Georgia)

**Character:** A heavy, slightly quirky grotesque names things (projects, initiatives, counts) with weight and
tight tracking. Geist carries everything you read. Mono is for small uppercase eyebrows, keys and codes. One italic
serif line is the screen speaking in its own voice. La corriente uses Geist and Geist Mono only.

### Hierarchy
- **Display** (900, 44px, 0.95): one per page at most: a year recap, a big count.
- **Headline** (800–900, 24px, tight): page and section titles ("Lo que hice").
- **Title** (700–800, 18px, tight tracking): card titles, project names, the Hoy heading; the mark's wordmark.
- **Body** (400–500, 14px, 1.45): everything read; 16px on inputs on phones so iOS doesn't zoom.
- **Label** (500, 10.5px mono, 0.12em, uppercase): eyebrows over columns and stations, ticket keys (no uppercase).
- **Voice** (italic serif): the single line under Inicio's headline and the building's captions.

### Named Rules
**The One Voice Rule.** The italic serif appears once per view, as the screen's own sentence. Never for UI labels,
buttons or data.

**The Numbers Are Names Rule.** Counts the owner reads at a glance (initiatives left, Te toca's number) set in the
display face, extra-bold.

## Layout

Content sits in a centred column up to 1480px, with a side gutter of 16px on phones and 32px from `sm` (640px),
never narrower than the notch inset. The sticky header is 48px plus the safe-area top, translucent with a blur.
Compañía and La corriente fill exactly the viewport below that header (`100svh - 49px`) and scroll inside
themselves; on phones they scroll as a page and leave room for the bottom tab bar.

The screen works from 320px. Below `sm` the header folds secondary items into a "⋯" menu, wide tables become stacked
rows, and controls grow to touch size on coarse pointers only (32px → 40px; La corriente's buttons are 44px
always), so the desktop layout does not change. A `tiny` variant (≤440×600) strips Inicio to its project cards. The
board is lanes, each with the same five columns; a column empty in every lane narrows to a strip.

## Elevation & Depth

Depth is light, not shadow. Surfaces sit flat in a tonal ladder (sunken → ground → card) separated by 1px hairlines
(`night-line`, a white at 8%). What rises from the page is lit: status-coloured glows around a live window, a
station, a pulsing dot. The only true drop shadow is the hover lift on cards that open something, and two soft
colour orbs drift behind the shell's page.

### Shadow Vocabulary
- **Hover lift** (`translateY(-3px); box-shadow: 0 18px 44px rgb(0 0 0 / 0.18)`, `0.45` in dark with a white 18%
  border): only on `(hover: hover)`, on cards that open something.
- **Window glow** (`box-shadow: 0 0 8–10px color-mix(status 45–70%, transparent)`): a lit window in its status colour.
- **Now breath** (`now-pulse`, 2.4s): a ring and a 60–80px halo in `status-now` on the one current card.
- **Stream pulse** (`cor-pulse`): a violet ring and halo on live work in La corriente; `cor-warm` the amber twin.

### Named Rules
**The Nothing-Moves-To-Look-Busy Rule.** Glow and pulse only where work is live or the owner is due. Idle things
are still. Everything stops under `prefers-reduced-motion`; colour changes may still ease (300ms).

**The One Breath Rule.** One element breathes per view: the owner's next move. With several floors waiting, only the
first one's Ahora card pulses.

## Shapes

Soft, consistent corners from a 10px base: 6px for small controls and windows, 8–10px for buttons, inputs and ticket
cards, 14px for cards and panels, 16–18px for large boards and sheets. Status dots, avatars and the live dot are
circles; filter chips and tags are pills. The building's stations are arched windows (`28px 28px 6px 6px`), towers
have 6px roofs. Borders are 1px hairlines; a planned (not yet started) tower or window is drawn dashed.

## Components

### Buttons
Soft, rounded, quick to respond.
- **Shape:** gently rounded (10px), 32px tall, 40px on touch.
- **Primary:** ink fill on the ground (light text on dark in Claro, dark text on light in Noche), medium weight; hover
  dims to 80%, and a press nudges it down 1px.
- **Outline / Ghost / Secondary:** hairline or no border; hover fills with the muted tone.
- **Focus:** a 3px ring in `ring` at 50%.
- **Stream (La corriente):** 44px tall, 18–22px side padding, primary is stream ink on stream ground and turns pure
  white on hover; secondary is a 16% white hairline.
- **The owner's one action** on a Compañía floor reads as a button, never a link.

### Chips
- **Style:** pill, tinted with a project's or status colour at low alpha, a solid dot before the label.
- **State:** the selected filter is a solid light pill; the others are tinted.

### Cards / Containers
- **Corner Style:** 14px.
- **Background:** `night-card` on the night ground (`day-card` in Claro).
- **Shadow Strategy:** flat with a 10% ring; the hover lift only when the card opens something.
- **Internal Padding:** 16px, 12px for the small size.

### Inputs / Fields
- **Style:** 1px `input` stroke, transparent (30% input tint in dark), 10px radius, 32px tall.
- **Focus:** border shifts to `ring` with a 3px ring at 50%.
- **Error / Disabled:** destructive border and ring at 20%; disabled at 50% opacity.

### Navigation
The sticky header: the mark and "Plania" in extra-bold display at left, the live dot ("En vivo", Done Green, with a
ping) and Bandeja's count at right. On phones a bottom tab bar holds the main places and a fixed bar above it holds
the one main button and Pedir.

### The Night Building (signature)
Inicio's city is one tower per open initiative; a window per ticket in its status colour; done windows are warm lit
yellow; a beam sweeps the sky over what waits on the owner; a crane with one light per working agent; a red beacon
on a roof that is shipping. Compañía is one tower with a floor per project and a window per teammate, lit only while
its run is live. The stage board's stations are arched windows that light in the stage colour while someone works
there. A window changing state eases into its new colour instead of snapping.

### Ticket card
Raised (`#1c2030`) with a hairline that strengthens on hover; a status line (dot + word in the status colour), a
two-line title, and a mono key. The open one is outlined in its status colour.

## Do's and Don'ts

### Do:
- **Do** use a status colour only for the state it names, with its `--ink-*` twin for text in light theme.
- **Do** keep the city and the building night in both themes.
- **Do** reserve orange for the owner's turn and let exactly one thing breathe.
- **Do** grow controls to touch size on `pointer: coarse` only, and give every hover effect a `(hover: hover)` guard.
- **Do** stop every animation under `prefers-reduced-motion`.
- **Do** keep La corriente's styles under `.cor` with `cor-` classes and `--cor-*` tokens.

### Don't:
- **Don't** animate idle things: no shimmer, spin or drift on work that isn't moving (the shell's two background
  orbs are the one exception).
- **Don't** use a status colour, violet or the brand gradient as decoration or a section background.
- **Don't** put violet into the app shell or the six status lights into La corriente.
- **Don't** use the italic serif for anything but the screen's one voice line.
- **Don't** put Claude's or Anthropic's names or marks into Plania's mark or name.
