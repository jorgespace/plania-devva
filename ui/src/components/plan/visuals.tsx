// Small visual vocabulary (direction A, "Noche"): the tone colours, flow arrows and a project's accent.
import { fallbackAccent, projectBrandAccent } from "@/components/plania-mark";
import type { StationTone } from "@/lib/lanes";
import { cn } from "@/lib/utils";

const TONE_VAR: Record<StationTone, string> = {
  done: "var(--status-done)",
  now: "var(--status-now)",
  review: "var(--status-review)",
  blocked: "var(--status-blocked)",
  owner: "var(--status-owner)",
  ready: "var(--status-ready)",
  pending: "var(--status-pending)",
};
const toneVar = (tone: StationTone) => TONE_VAR[tone];

// PLA-I53-5: the words for a ticket's stage or status live in lib/etapas.ts (ETAPA_WORD), the app's one map.

/** Short label for a station: "F1" from "F1 · Migración…", else the first words of the title. */
export function shortLabel(title: string): string {
  const head = title.split(/\s+[·:—-]\s+/)[0] ?? title;
  if (head.length <= 18) return head;
  return title.split(/\s+/).slice(0, 2).join(" ");
}

/** Arrow between columns. Moving lanes get marching dashes; still lanes a dotted, quiet arrow. */
export function FlowArrow({ tone, moving, className }: { tone: StationTone; moving: boolean; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 44 44"
      className={cn("size-11 shrink-0", className)}
      fill="none"
      stroke={moving ? toneVar(tone) : "var(--status-pending)"}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 22 H33" className={moving ? "flow-dash" : undefined} strokeDasharray={moving ? undefined : "3 6"} />
      <path d="M27 14 L36 22 L27 30" />
    </svg>
  );
}

/** Down arrow for the stacked phone layout. */
export function FlowArrowDown({ tone, moving }: { tone: StationTone; moving: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 44 36"
      className="mx-auto h-9 w-11"
      fill="none"
      stroke={moving ? toneVar(tone) : "var(--status-pending)"}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 3 V26" className={moving ? "flow-dash" : undefined} strokeDasharray={moving ? undefined : "3 6"} />
      <path d="M14 20 L22 29 L30 20" />
    </svg>
  );
}

// One accent per project for the stripe and kicker: its logo's hue, else one picked stably by slug.
/** An accent as text: full strength on dark, mixed toward the foreground on light so it passes 4.5:1. */
export const accentInk = (color: string) => `color-mix(in oklab, ${color} var(--accent-ink), var(--foreground))`;

export function projectAccent(slug: string): [string, string] {
  const brand = projectBrandAccent(slug);
  if (brand) return [brand, brand];
  return fallbackAccent(slug);
}
