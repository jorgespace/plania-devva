// PLA-I119-3: the Diseño review's pure logic, tested without a browser (test/i119-diseno-ui.test.ts). The page is
// ui/src/components/corriente/ficha-diseno.tsx; the words are lib/diseno-words.ts.
//
// The owner reviews a round of Artist's frames: he picks one of Artist's options when there are several, pins notes
// on frames of any option, and one button at the foot of his notes says what happens next. Drafts stay on the device
// until he sends them.
import type { DesignRound, IdeaAnswerInput, IdeaFrame, IdeaNote } from "./api";

export type DesignOption = { group: string; name: string; line: string };
export type NoteAnswer = { note: number; done: boolean; text: string };
export type DesignData = { approach?: string; options?: DesignOption[]; recommended?: string; answers?: NoteAnswer[] };
export type Draft = { notes: IdeaNote[]; text: string; group: string | null };
export const EMPTY_DRAFT: Draft = { notes: [], text: "", group: null };

const up = (g: string | null | undefined) => (g ?? "").trim().toUpperCase();

/** Artist's options for this round: the delivered ones whose frames are in the round, in the delivered order. Fewer
 *  than two means there is nothing to choose. */
export function optionsOf(data: DesignData | null | undefined, frames: IdeaFrame[]): DesignOption[] {
  const groups = new Set(frames.map((f) => up(f.group)).filter(Boolean));
  const opts = (data?.options ?? []).map((o) => ({ ...o, group: up(o.group) })).filter((o) => groups.has(o.group));
  return opts.length >= 2 ? opts : [];
}

/** The frames in the strip, under their option when there are options; one untitled section otherwise. */
export function sectionsOf(frames: IdeaFrame[], options: DesignOption[]): { option: DesignOption | null; frames: IdeaFrame[] }[] {
  if (!options.length) return [{ option: null, frames }];
  const out = options.map((o) => ({ option: o as DesignOption | null, frames: frames.filter((f) => up(f.group) === o.group) }));
  const rest = frames.filter((f) => !options.some((o) => o.group === up(f.group)));
  if (rest.length) out.push({ option: null, frames: rest });
  return out.filter((s) => s.frames.length);
}

/** The option a frame belongs to, when the round has options. */
export const optionOfFrame = (frames: IdeaFrame[], options: DesignOption[], frame: string): DesignOption | null => {
  const g = up(frames.find((f) => f.frame === frame)?.group);
  return options.find((o) => o.group === g) ?? null;
};

/** What the button at the foot of his notes does. */
export type Action =
  | { kind: "ok" } // «Me gusta, que siga» / «Va con la A, que siga»
  | { kind: "pick"; group: string } // another option as it is
  | { kind: "notes"; n: number } // notes, no options
  | { kind: "option-notes"; group: string; n: number }; // an option with notes

export function actionOf(draft: Draft, options: DesignOption[], recommended: string | null | undefined): Action {
  const n = draft.notes.filter((x) => x.text.trim()).length + (draft.text.trim() ? 1 : 0);
  const rec = up(recommended) || options[0]?.group || "";
  const chosen = options.length ? up(draft.group) || rec : "";
  if (!n) return options.length && chosen !== rec ? { kind: "pick", group: chosen } : { kind: "ok" };
  return options.length ? { kind: "option-notes", group: chosen, n } : { kind: "notes", n };
}

/** The answer the button sends. */
export function answerOf(draft: Draft, action: Action): Omit<IdeaAnswerInput, "stop"> {
  const notes = draft.notes.filter((x) => x.text.trim()).map((x) => ({ ...x, text: x.text.trim() }));
  const text = draft.text.trim() ? { text: draft.text.trim() } : {};
  if (action.kind === "ok") return { verdict: "ok" };
  if (action.kind === "pick") return { verdict: "opcion", group: action.group };
  if (action.kind === "notes") return { verdict: "cambios", ...text, ...(notes.length ? { notes } : {}) };
  return { verdict: "opcion", group: action.group, ...text, ...(notes.length ? { notes } : {}) };
}

/** Where a round's draft is kept on this device. */
export const draftKey = (slug: string, key: string, ronda: number) => `plania.diseno.${slug}.${key}.${ronda}`;

export function readDraft(store: Pick<Storage, "getItem"> | null, k: string): Draft {
  try {
    const raw = store?.getItem(k);
    if (!raw) return EMPTY_DRAFT;
    const v = JSON.parse(raw) as Partial<Draft>;
    const notes = Array.isArray(v.notes) ? v.notes.filter((n): n is IdeaNote => !!n && typeof n.frame === "string" && typeof n.x === "number" && typeof n.y === "number" && typeof n.text === "string") : [];
    return { notes, text: typeof v.text === "string" ? v.text : "", group: typeof v.group === "string" ? v.group : null };
  } catch {
    return EMPTY_DRAFT;
  }
}

export const isEmptyDraft = (d: Draft) => !d.notes.length && !d.text.trim() && !d.group;

/** A pin where he clicked, in percent of the frame, one decimal. */
export const pinAt = (frame: string, r: { left: number; top: number; width: number; height: number }, x: number, y: number): IdeaNote => ({
  frame,
  x: Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * 1000) / 10,
  y: Math.round(Math.max(0, Math.min(1, (y - r.top) / r.height)) * 1000) / 10,
  text: "",
});

/** The state of the latest round, for the page. */
export type Phase = "review" | "sent" | "closed";
export function phaseOf(open: boolean, latest: DesignRound | undefined, stopAnswer: { verdict: string } | null): Phase {
  if (!open || !latest) return "closed";
  if (!stopAnswer) return "review";
  return stopAnswer.verdict === "cambios" || stopAnswer.verdict === "opcion" ? "sent" : "closed";
}

/** The round before the latest, whose notes Artist answered in this delivery. */
export const answeredRound = (rounds: DesignRound[]): DesignRound | null => (rounds.length >= 2 ? rounds[rounds.length - 2]! : null);

/** A frame of an earlier round with the same label, to compare with. */
export const previousFrame = (rounds: DesignRound[], ronda: number, frame: string): IdeaFrame | null => {
  for (let i = rounds.findIndex((r) => r.ronda === ronda) - 1; i >= 0; i--) {
    const f = rounds[i]!.frames.find((x) => x.frame === frame);
    if (f) return f;
  }
  return null;
};
