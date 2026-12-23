// PLA-359: the question a delivery of one of the four fixed kinds (payments, deleting data, sign-in, releases) asks the
// owner. The box used to read «Toca datos guardados: siempre te pregunta, la decides tú. Por store.ts («await
// db.delete(filmiaListItems)…»)»: the rule that fired and the code behind it, which says nothing to a person about the
// app. Now the builder, who read the code, writes at finish what changes for a person and the worst case with how to
// recover; when it did not, a fixed sentence per kind stands in. The rule and the code stay, behind «Ver el código».
import { z } from "zod";
import type { Q } from "../mcp/tx.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import type { FixedKind } from "./levels.js";

export const OWNER_QUESTION_EV = "task.owner_question";
export const OWNER_QUESTION_LIM = { cambia: 200, si_falla: 200 } as const;

export const ownerQuestionSchema = z
  .object({
    cambia: z.string().trim().min(1).max(OWNER_QUESTION_LIM.cambia),
    si_falla: z.string().trim().min(1).max(OWNER_QUESTION_LIM.si_falla),
  })
  .strict();
export type OwnerQuestion = z.infer<typeof ownerQuestionSchema>;

// Code in a sentence for the owner: a call (x.y(), a backtick, a path with a folder and an extension, an arrow or an
// await. Plain words with a parenthesis («(en /admin)») pass.
const CODE = [/\x60/, /\b\w+\.\w+\s*\(/, /(?:^|\s)(?:[\w.@-]+\/)+[\w.@-]+\.(?:tsx?|jsx?|mjs|cjs|sql|json|rb|py|go|php|ya?ml|toml)\b/, /=>/, /\bawait\s/, /\b(delete\s+from|drop\s+table|truncate)\b/i, /;\s*$/];

/** The fields of an owner question that read as code, or an empty list. */
export function codeIn(q: OwnerQuestion): Array<keyof OwnerQuestion> {
  return (Object.keys(q) as Array<keyof OwnerQuestion>).filter((k) => CODE.some((re) => re.test(q[k])));
}

export const OWNER_QUESTION_WORDS = defineWords({
  es: {
    // What the change can do, when the builder wrote nothing: one sentence per fixed kind.
    fallback: {
      deleting_data: "Este cambio puede borrar información guardada en la app. Revisa qué borra antes de aceptar.",
      payments: "Este cambio toca cómo se cobra en la app. Revisa que nadie pague de más ni de menos antes de aceptar.",
      sign_in: "Este cambio toca cómo se entra a la app. Revisa que nadie quede fuera ni entre quien no debe antes de aceptar.",
      releases: "Este cambio toca cómo se publica la app. Revisa qué cambia al publicar antes de aceptar.",
    } as Record<FixedKind, string>,
    ask: "¿Te parece bien?",
    missing:
      "this delivery counts as payments, deleting data, sign-in or releases, so it waits for the owner, and finish got no pregunta: the owner sees a generic sentence. Next time pass pregunta {cambia, si_falla} in plain words, in the owner's language",
  },
  en: {
    fallback: {
      deleting_data: "This change can delete information saved in the app. Check what it deletes before accepting.",
      payments: "This change touches how the app charges. Check that nobody pays too much or too little before accepting.",
      sign_in: "This change touches how people get into the app. Check that nobody is locked out or let in wrongly before accepting.",
      releases: "This change touches how the app ships. Check what changes when it ships before accepting.",
    } as Record<FixedKind, string>,
    ask: "Does that look right?",
    missing:
      "this delivery counts as payments, deleting data, sign-in or releases, so it waits for the owner, and finish got no pregunta: the owner sees a generic sentence. Next time pass pregunta {cambia, si_falla} in plain words, in the owner's language",
  },
});

/** What the decision box shows for a fixed-kind hold: the question (the builder's or the kind's), the worst case when the
 *  builder gave one, and the technical line behind «Ver el código». */
export type OwnerAsk = { pregunta: string; si_falla: string | null; detalle: string; propia: boolean };

/** The builder's latest question on a step, or null. */
export async function builderQuestionOf(db: Q, taskId: string): Promise<OwnerQuestion | null> {
  const [row] = await readerOf(db).find("events", { taskId, type: OWNER_QUESTION_EV }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  const parsed = ownerQuestionSchema.safeParse(row?.payload ? { cambia: (row.payload as OwnerQuestion).cambia, si_falla: (row.payload as OwnerQuestion).si_falla } : null);
  return parsed.success ? parsed.data : null;
}

/** The ask for a fixed-kind hold: the builder's words when it gave them, else the first kind's sentence. */
export function ownerAsk(fixed: readonly string[], detalle: string, q: OwnerQuestion | null): OwnerAsk {
  if (q) return { pregunta: q.cambia, si_falla: q.si_falla, detalle, propia: true };
  const w = say(OWNER_QUESTION_WORDS);
  const kinds = [...new Set(fixed)].filter((k): k is FixedKind => k in w.fallback);
  const pregunta = kinds.length ? kinds.map((k) => w.fallback[k]).join(" ") : w.fallback.deleting_data;
  return { pregunta, si_falla: null, detalle, propia: false };
}
