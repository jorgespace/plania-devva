// PLA-I86-3 (fork PLA-I3-13): the seam for a service's «conexión de prueba». Work on a service gets a test connection against the
// service's twin, never the service itself. Twins do not exist yet: step 11 of Plania 2 builds them. This file is only
// the seam: a directory that answers which twin a service has (none, today) and how to try a connection to it. Step 11
// replaces the directory with setTwinDirectory; nothing else here changes.
import type { Project } from "../db/schema.js";
import { defineWords, say } from "../words.js";

export type Twin = { service: string; url: string };
export type TwinDirectory = {
  /** The service's twin for this project, or null when it has none. */
  twinOf(project: Pick<Project, "id" | "slug" | "settings">, service: string): Promise<Twin | null>;
  /** One test connection against a twin. Never against the real service. */
  tryConnection(twin: Twin): Promise<{ ok: boolean; detail: string }>;
  /** PLA-I86-8: every twin the project has, for the tender's refresh. Missing: none. */
  twinsOf?(project: Pick<Project, "id" | "slug" | "settings">): Promise<Twin[]>;
  /** PLA-I86-8: bring one twin up to date with its service's recorded behaviour. Missing: a test connection stands in. */
  refresh?(twin: Twin): Promise<{ ok: boolean; detail: string }>;
};

/** Today's directory: no service has a twin. */
export const NO_TWINS: TwinDirectory = {
  twinOf: async () => null,
  tryConnection: async () => ({ ok: false, detail: "no twin" }),
  twinsOf: async () => [],
};

let directory: TwinDirectory = NO_TWINS;
export const setTwinDirectory = (d: TwinDirectory | null): void => {
  directory = d ?? NO_TWINS;
};
export const twinDirectory = (): TwinDirectory => directory;

/** What the record keeps: the service, whether it has a twin, the connection's outcome (null: not tried) and a note. */
export type ServiceCheck = { service: string; twin: boolean; ok: boolean | null; note: string };

export const TWIN_WORDS = defineWords({
  es: {
    noTwin: (service: string) => `${service} todavía no tiene gemelo: la conexión de prueba se hará contra su gemelo cuando exista. Nada se conecta al servicio de verdad.`,
    ok: (service: string) => `La conexión de prueba con el gemelo de ${service} funcionó.`,
    failed: (service: string) => `La conexión de prueba con el gemelo de ${service} falló.`,
  },
  en: {
    noTwin: (service: string) => `${service} has no twin yet: the test connection will run against its twin once it exists. Nothing connects to the real service.`,
    ok: (service: string) => `The test connection to ${service}'s twin worked.`,
    failed: (service: string) => `The test connection to ${service}'s twin failed.`,
  },
});

/** The «conexión de prueba» for one service: against its twin when it has one, else the record says it has none. */
export async function testConnection(project: Pick<Project, "id" | "slug" | "settings">, service: string, dir: TwinDirectory = directory): Promise<ServiceCheck> {
  const w = say(TWIN_WORDS);
  const twin = await dir.twinOf(project, service).catch(() => null);
  if (!twin) return { service, twin: false, ok: null, note: w.noTwin(service) };
  const out = await dir.tryConnection(twin).catch(() => ({ ok: false, detail: "error" }));
  return { service, twin: true, ok: out.ok, note: out.ok ? w.ok(service) : w.failed(service) };
}

// Which outside service an idea's words name, if any: a known name first, else a generic word for one.
const KNOWN = ["Stripe", "PayPal", "Mercado Pago", "Twilio", "SendGrid", "Resend", "Mailgun", "Postmark", "Slack", "WhatsApp", "Telegram", "Google Calendar", "Google Maps", "Google Sheets", "GitHub", "Shopify", "OpenAI", "Supabase", "Firebase", "Algolia", "Cloudinary", "S3", "Zoom", "Calendly", "HubSpot", "Notion", "Airtable"];
const GENERIC = /\b(api externa|servicio externo|integraci[oó]n con|webhooks?|external (api|service)|third[- ]party|integrat(e|ion) with)\b/i;

export function serviceNamed(text: string): string | null {
  for (const name of KNOWN) if (new RegExp(`\\b${name.replace(/ /g, "\\s*")}\\b`, "i").test(text)) return name;
  const g = GENERIC.exec(text);
  return g ? say(SERVICE_WORDS).generic : null;
}

export const SERVICE_WORDS = defineWords({
  es: { generic: "El servicio externo" },
  en: { generic: "The outside service" },
});
