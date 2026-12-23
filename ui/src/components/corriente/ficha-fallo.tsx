// PLA-I106-6: an action or a read that failed says so where it happened, in one line, with «Reintentar» (rule 8 of
// the ficha's polish). The server's own refusal keeps the words the screen already has for its code (acts-words);
// anything else reads as the caller's plain sentence.
import { ApiError } from "@/lib/api";
import { ACTS_WORDS } from "@/lib/acts-words";
import { words } from "@/lib/i18n";
import { FICHA_PASO_WORDS } from "@/lib/ficha-paso-words";

/** What to say about a failure: the known refusal for the server's code, else the fallback. */
export const falloText = (e: unknown, fallback: string): string => {
  const known = e instanceof ApiError ? words(ACTS_WORDS).steerRefusal[e.code] : undefined;
  return known ? `${fallback} ${known}` : fallback;
};

export const Fallo = ({ text, onRetry, busy, control }: { text: string; onRetry: () => void; busy?: boolean; control: string }) => {
  const w = words(FICHA_PASO_WORDS);
  return (
    <p className="fi-fallo" role="alert" data-fallo={control}>
      <span className="fi-fallo-t">{text}</span>
      <button type="button" className="fi-btn fi-fallo-b" disabled={busy} onClick={onRetry} data-control={`${control}-reintentar`}>
        {busy ? w.reintentando : w.reintentar}
      </button>
    </p>
  );
};
