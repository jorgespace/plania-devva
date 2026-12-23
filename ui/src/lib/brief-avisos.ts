// PLA-379: which messages of the company thread are notices in the Brief: Asistente's, newest first, the last ten.
// The owner's own messages (requests sent without a project) stay out. No "@/" imports: tests read this with node.
import type { ThreadMessage } from "./api.js";

export const AVISOS_MAX = 10;
const byOwner = (m: Pick<ThreadMessage, "author">) => m.author.agent === "owner" || m.author.role === "ceo" || m.author.role === "owner";
export const avisosOf = <T extends Pick<ThreadMessage, "author" | "at">>(messages: readonly T[]): T[] =>
  [...messages].filter((m) => !byOwner(m)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, AVISOS_MAX);
