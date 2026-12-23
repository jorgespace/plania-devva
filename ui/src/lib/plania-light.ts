// Plania Light on this screen: the one line Plomería and the limits page show about the copy that goes to Light
// (src/jobs/light-sync.ts writes the state it reads, src/light/status.ts serves it). Pure, no "@/" imports: the
// server imports it for the limits page.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

/** Why a Light address and secret do not work (src/light/sign.ts checkLight). */
export type LightConfigError = "HALF" | "NOT_URL" | "NOT_HTTPS" | "SHORT_SECRET" | "REUSED_SECRET";

export type LightStatusView = {
  /** The address and secret are set and valid: light-sync runs. */
  on: boolean;
  /** Where they come from: .env (either variable set there wins) or the Plania Light page. */
  source: "env" | "screen" | null;
  /** Set but wrong (half set, not https, a short or reused secret): why it is off, in a few words (English, logs). */
  config_error: string | null;
  config_code: LightConfigError | null;
  last_ok_at: string | null;
  last_attempt_at: string | null;
  /** How many projects went out in the last send Light accepted. */
  projects: number;
  /** Why the last attempt did not go through, null when it did. */
  error: string | null;
  /** When the secret check stopped the last send: the fields (never the values). */
  blocked: string[];
};

export const PLANIA_LIGHT_WORDS = defineWords({
  es: {
    title: "Plania Light",
    off: "Apagado. Se conecta en Plania Light, en el menú ⋯.",
    badConfig: "Apagado: la configuración no sirve. Revisa PLANIA_LIGHT_URL y PLANIA_LIGHT_SECRET en el archivo .env.",
    badScreen: "Apagado: la dirección o la clave guardadas no sirven. Revísalas en Plania Light, en el menú ⋯.",
    never: "Encendido. Todavía no se ha enviado nada.",
    sent: (n: number, when: string) => `Encendido. ${n === 1 ? "Sale 1 proyecto" : `Salen ${n} proyectos`}; el último envío fue ${when}.`,
    blocked: (fields: string) => `No se envió nada: el revisor de secretos encontró algo en ${fields}. Corrige ese texto en Plania y se enviará solo.`,
    failed: (when: string | null) => `El último intento falló${when ? ` (${when})` : ""}; Plania lo vuelve a intentar sola.`,
    ago: (min: number) => (min < 1 ? "hace un momento" : min < 60 ? `hace ${min} min` : min < 60 * 24 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} días`),
  },
  en: {
    title: "Plania Light",
    off: "Off. Connect it in Plania Light, in the ⋯ menu.",
    badConfig: "Off: the settings do not work. Check PLANIA_LIGHT_URL and PLANIA_LIGHT_SECRET in the .env file.",
    badScreen: "Off: the saved address or key do not work. Check them in Plania Light, in the ⋯ menu.",
    never: "On. Nothing has been sent yet.",
    sent: (n: number, when: string) => `On. ${n === 1 ? "1 project goes out" : `${n} projects go out`}; the last send was ${when}.`,
    blocked: (fields: string) => `Nothing was sent: the secrets scanner found something in ${fields}. Fix that text in Plania and it will send on its own.`,
    failed: (when: string | null) => `The last try failed${when ? ` (${when})` : ""}; Plania tries again on its own.`,
    ago: (min: number) => (min < 1 ? "just now" : min < 60 ? `${min} min ago` : min < 60 * 24 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`),
  },
});

/** The fields the scanner stopped, said plainly (an idea's title, not a JSON path). */
const FIELDS: [RegExp, FieldName][] = [
  [/\.ideas\[\d+\]\.title$/, "ideaTitle"],
  [/\.initiatives\[\d+\]\.title$/, "initiativeTitle"],
  [/\.initiatives\[\d+\]\.next_action$/, "initiativeNext"],
  [/\.te_toca\.items\[\d+\]\.title$/, "teToca"],
  [/\.running\[\d+\]\./, "agent"],
  [/^projects\[\d+\]\.title$/, "projectTitle"],
  [/^projects\[\d+\]\.headline$/, "projectHeadline"],
  [/^activity\[\d+\]/, "activity"],
  [/^headline\./, "headline"],
];
type FieldName = keyof typeof FIELD_WORDS.es;
const FIELD_WORDS = defineWords({
  es: {
    ideaTitle: "el título de una idea",
    initiativeTitle: "el título de una iniciativa",
    initiativeNext: "lo siguiente de una iniciativa",
    teToca: "algo de lo que te toca",
    agent: "el nombre de un agente",
    projectTitle: "el nombre de un proyecto",
    projectHeadline: "la línea de un proyecto",
    activity: "una línea de lo que pasó",
    headline: "el titular de inicio",
    other: "un texto",
  },
  en: {
    ideaTitle: "an idea's title",
    initiativeTitle: "an initiative's title",
    initiativeNext: "an initiative's next step",
    teToca: "something that is your turn",
    agent: "an agent's name",
    projectTitle: "a project's name",
    projectHeadline: "a project's line",
    activity: "a line of what happened",
    headline: "the home headline",
    other: "a text",
  },
});
export function fieldWords(field: string, language: Language = getLanguage()): string {
  const name = FIELDS.find(([re]) => re.test(field))?.[1] ?? "other";
  return words(FIELD_WORDS, language)[name];
}

/** The line, or null when Light was never set up (nothing to say). */
export function lightLine(v: LightStatusView | null, nowMs = Date.now(), language: Language = getLanguage()): string | null {
  const w = words(PLANIA_LIGHT_WORDS, language);
  if (!v) return null;
  if (v.config_error) return v.source === "screen" ? w.badScreen : w.badConfig;
  if (!v.on) return w.off;
  const ago = (iso: string | null) => (iso ? w.ago(Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000))) : null);
  if (v.blocked.length) return w.blocked([...new Set(v.blocked.map((f) => fieldWords(f, language)))].join(", "));
  if (v.error) return w.failed(ago(v.last_attempt_at));
  if (!v.last_ok_at) return w.never;
  return w.sent(v.projects, ago(v.last_ok_at)!);
}

// ---- The Plania Light page (⋯ menu): connect this Plania to the owner's own Light (src/light/settings.ts).

/** What GET /api/light answers. */
export type LightSettingsView = {
  source: "env" | "screen" | null;
  /** The Light's address (not secret); null when none is set. */
  url: string | null;
  /** Whether a secret is saved; the secret itself never comes back to the screen. */
  secret_set: boolean;
  /** This browser may change the settings: they are not in .env and it is on this machine. */
  can_change: boolean;
  why_not: "ENV" | "NOT_LOOPBACK" | null;
  /** The background jobs run in this server, so light-sync starts as soon as the settings are saved. */
  hosted: boolean;
  status: LightStatusView | null;
};

/** What «Probar conexión» found (POST /api/light/test). */
export type LightTestResult =
  | { result: "OK"; projects: number }
  | { result: "BAD_SETTINGS"; code: LightConfigError }
  | { result: "REFUSED"; status: number }
  | { result: "OFF" | "UNREACHABLE" | "BLOCKED" | "CONTRACT" | "SIGNATURE" | "VERSION" | "TOO_OFTEN" | "NOT_LIGHT" };

export const LIGHT_PAGE_WORDS = defineWords({
  es: {
    kicker: "Conexión",
    title: "Plania Light",
    lead: "Tu plan en el teléfono, desde tu propio Plania Light. Plania le manda una copia firmada de tus proyectos y las fotos de lo que te espera; de vuelta llegan tus ideas, tus respuestas y tus comentarios. Publicar sigue siendo solo aquí. Las fotos se apagan por proyecto en Ajustes, en Avanzado.",
    status: "Estado",
    none: "No hay ningún Plania Light conectado.",
    address: "Dirección de tu Plania Light",
    addressHint: "La de tu despliegue, por ejemplo https://mi-light.vercel.app.",
    secret: "Clave compartida",
    secretHint: "La misma que tiene tu Plania Light en PLANIA_LIGHT_SECRET. Genera una aquí y ponla allá, o pega la que ya tienes.",
    secretSaved: "Hay una clave guardada. Déjalo vacío para conservarla.",
    generate: "Generar clave",
    copy: "Copiar",
    copied: "Clave copiada",
    copyFirst: "Pon esta clave en PLANIA_LIGHT_SECRET de tu Plania Light (en Vercel: Settings → Environment Variables) y vuelve a desplegarlo. Después de guardar ya no se muestra.",
    save: "Guardar y conectar",
    saved: "Guardado. Plania envía la primera copia ahora.",
    savedNotHosted: "Guardado. Este servidor corre sin trabajos en segundo plano: los envíos empiezan cuando Plania arranque normalmente.",
    saveFailed: "No se pudo guardar.",
    test: "Probar conexión",
    testFailed: "No se pudo probar.",
    disconnect: "Desconectar",
    disconnected: "Plania Light desconectado.",
    envNote: "Esta conexión está en el archivo .env (PLANIA_LIGHT_URL y PLANIA_LIGHT_SECRET), que manda sobre esta página. Para cambiarla aquí, quita esas dos líneas y reinicia Plania.",
    notLoopback: "Para cambiar la conexión abre Plania en esta misma computadora. Desde el teléfono solo puedes verla.",
    invalid: {
      HALF: "Faltan la dirección o la clave.",
      NOT_URL: "La dirección no es una dirección web.",
      NOT_HTTPS: "La dirección debe empezar con https:// (http:// solo para un Plania Light en esta computadora).",
      SHORT_SECRET: "La clave debe tener al menos 32 caracteres.",
      REUSED_SECRET: "Plania ya usa esa clave para otra cosa: dale a Plania Light una propia.",
    } satisfies Record<LightConfigError, string>,
    result: {
      OK: (n: number) => `Conectado: Plania Light recibió ${n === 1 ? "1 proyecto" : `${n} proyectos`}.`,
      OFF: "No hay ningún Plania Light conectado.",
      UNREACHABLE: "No se pudo llegar a esa dirección. Revisa que esté bien escrita y que tu Plania Light esté desplegado.",
      SIGNATURE: "Plania Light rechazó la firma: la clave no es la misma en los dos lados, o la hora de esta computadora está mal.",
      VERSION: "Plania Light y esta Plania hablan versiones distintas: actualiza el que esté atrás.",
      TOO_OFTEN: "Demasiados envíos seguidos. Espera un minuto y vuelve a probar.",
      NOT_LIGHT: "En esa dirección no hay un Plania Light.",
      BLOCKED: "No se envió nada: el revisor de secretos encontró algo. El estado dice dónde.",
      CONTRACT: "No se envió nada: la copia no salió completa. Avisa a quien mantiene tu Plania.",
      REFUSED: (status: number) => `Plania Light respondió con un error (${status}).`,
    },
  },
  en: {
    kicker: "Connection",
    title: "Plania Light",
    lead: "Your plan on the phone, from your own Plania Light. Plania sends it a signed copy of your projects and the pictures of what waits for you; your ideas, answers and comments come back. Publishing stays only here. Pictures are turned off per project in Settings, under Advanced.",
    status: "Status",
    none: "No Plania Light is connected.",
    address: "Your Plania Light's address",
    addressHint: "Your deploy's, for example https://my-light.vercel.app.",
    secret: "Shared key",
    secretHint: "The same one your Plania Light holds in PLANIA_LIGHT_SECRET. Make one here and put it there, or paste the one you have.",
    secretSaved: "A key is saved. Leave this empty to keep it.",
    generate: "Make a key",
    copy: "Copy",
    copied: "Key copied",
    copyFirst: "Put this key in PLANIA_LIGHT_SECRET of your Plania Light (on Vercel: Settings → Environment Variables) and deploy it again. Once saved it is not shown again.",
    save: "Save and connect",
    saved: "Saved. Plania sends the first copy now.",
    savedNotHosted: "Saved. This server runs without background jobs: sending starts when Plania starts normally.",
    saveFailed: "Could not save.",
    test: "Test the connection",
    testFailed: "Could not test.",
    disconnect: "Disconnect",
    disconnected: "Plania Light disconnected.",
    envNote: "This connection is in the .env file (PLANIA_LIGHT_URL and PLANIA_LIGHT_SECRET), which wins over this page. To change it here, remove those two lines and restart Plania.",
    notLoopback: "To change the connection, open Plania on this same computer. From the phone you can only see it.",
    invalid: {
      HALF: "The address or the key is missing.",
      NOT_URL: "The address is not a web address.",
      NOT_HTTPS: "The address must start with https:// (http:// only for a Plania Light on this computer).",
      SHORT_SECRET: "The key must be at least 32 characters.",
      REUSED_SECRET: "Plania already uses that key for something else: give Plania Light one of its own.",
    } satisfies Record<LightConfigError, string>,
    result: {
      OK: (n: number) => `Connected: Plania Light received ${n === 1 ? "1 project" : `${n} projects`}.`,
      OFF: "No Plania Light is connected.",
      UNREACHABLE: "Could not reach that address. Check it is written right and your Plania Light is deployed.",
      SIGNATURE: "Plania Light refused the signature: the key is not the same on both sides, or this computer's clock is off.",
      VERSION: "Plania Light and this Plania speak different versions: update the one that is behind.",
      TOO_OFTEN: "Too many sends in a row. Wait a minute and test again.",
      NOT_LIGHT: "There is no Plania Light at that address.",
      BLOCKED: "Nothing was sent: the secrets scanner found something. The status says where.",
      CONTRACT: "Nothing was sent: the copy did not come out whole. Tell whoever maintains your Plania.",
      REFUSED: (status: number) => `Plania Light answered with an error (${status}).`,
    },
  },
});

/** «Probar conexión»'s answer, said plainly. */
export function lightTestLine(r: LightTestResult, language: Language = getLanguage()): string {
  const w = words(LIGHT_PAGE_WORDS, language);
  if (r.result === "OK") return w.result.OK(r.projects);
  if (r.result === "REFUSED") return w.result.REFUSED(r.status);
  if (r.result === "BAD_SETTINGS") return w.invalid[r.code];
  return w.result[r.result];
}

/** A new shared key: 32 random bytes as hex (64 characters), made in the browser, the way Light's README says. */
export function newLightKey(fill: (bytes: Uint8Array<ArrayBuffer>) => void = (b) => void crypto.getRandomValues(b)): string {
  const bytes = new Uint8Array(32);
  fill(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
