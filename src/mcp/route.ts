// PLA-I111-2 («La ruta a medida»): what a change touches decides which stops an idea needs. At the idea stage the
// server proposes a route from the idea's words and the owner's pictures (a pasted screenshot is a strong screen
// signal); the product owner confirms it, or changes it with a reason, through deliver_stage idea {touches, route}.
// The app map (PLA-I110) will add the screens an idea names; until then the words decide.
//
//   touches    screen     something a person sees on a screen changes: Design is needed
//              behaviour  the app does something new without a screen of its own (a mail, an export, a job)
//              internal   nothing anyone sees: data, rules, a refactor
// A route that skips Design on an idea that touches a screen is refused (ROUTE_CONTRADICTS). Skipping Design where
// the words or the pictures read as a screen needs a reason that names what the PO read in the code (a path or a file).
// Skipping Research needs a reason (the answer is in the pinned decisions, the code or an earlier idea).
// Pure: the caller reads the words, the picture count and the project's record.
import { ToolError } from "./errors.js";
import { ROUTE_OPTIONAL, routeWith, type OptionalStage, type Stage } from "./ideas.js";

export const TOUCHES = ["screen", "behaviour", "internal"] as const;
export type Touches = (typeof TOUCHES)[number];
export type RouteChoice = { needed: boolean; why: string | null };
export type RouteInput = Partial<Record<OptionalStage, { needed?: boolean; why?: string }>>;
export type RouteProposal = { touches: Touches; research: RouteChoice; design: RouteChoice; signals: string[] };
export type RouteDecision = { touches: Touches; research: RouteChoice; design: RouteChoice; route: Stage[] | null; proposed: RouteProposal };

// Words that name something on a screen, Spanish and English, accents optional.
const SCREEN_WORDS =
  /\b(pantallas?|p[aá]ginas?|vistas?|botones|bot[oó]n|men[uú]s?|iconos?|[ií]conos?|colou?r(es)?|dise[nñ]o|maquetas?|layout|tarjetas?|modal(es)?|formularios?|pesta[nñ]as?|barras?|tablas? (de|con) |gr[aá]ficas?|portada|tema oscuro|modo oscuro|tipograf[ií]a|fuentes? de letra|se ve|que se vea|mostrar|muestre|aparezca|screens?|pages?|views?|buttons?|menus?|icons?|cards?|forms?|tabs?|dark mode|ui|ux|css|landing|dashboard|panel)\b/i;
// Words that name something the app does with no screen of its own.
const BEHAVIOUR_WORDS = /\b(correos?|emails?|e-mails?|mails?|notificaci[oó]n(es)?|avisos?|mensajes?|sms|whatsapp|export(ar|a|e)?|exportaci[oó]n|csv|pdf|webhooks?|cron|cada noche|cada d[ií]a|cada hora|tarea programada|recordatorios?|notifications?|reminders?|scheduled|nightly|job)\b/i;
// A reason that names the code: a path, a file with its extension, or a glob.
const NAMES_CODE = /([\w.-]+\/[\w.*/-]+|\b[\w-]+\.(tsx?|jsx?|mjs|css|sql|py|rb|go|json|ya?ml|md)\b)/i;
const thin = (s: string | null | undefined) => !s || s.replace(/\s+/g, " ").trim().split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 3;

/**
 * The route the server proposes for an idea. Research stays in unless the PO says why not. Design stays in when the
 * words or the pictures read as a screen, or when the project's routes missed too often lately (designByDefault, the
 * reason in one line: PLA-I111-6).
 */
export function proposeRoute(f: { text: string; images: number; designByDefault?: string | null }): RouteProposal {
  const signals: string[] = [];
  if (f.images > 0) signals.push(`images:${f.images}`);
  const screen = SCREEN_WORDS.exec(f.text);
  if (screen) signals.push(`screen_words:${screen[0].toLowerCase()}`);
  const behaviour = BEHAVIOUR_WORDS.exec(f.text);
  if (behaviour) signals.push(`behaviour_words:${behaviour[0].toLowerCase()}`);
  const touches: Touches = f.images > 0 || screen ? "screen" : behaviour ? "behaviour" : "internal";
  const designWhy =
    touches === "screen"
      ? f.images > 0
        ? "the owner pasted a picture: a screen is in play"
        : `the words name a screen («${screen![0]}»)`
      : f.designByDefault
        ? f.designByDefault
        : touches === "behaviour"
          ? "the words name something the app does with no screen of its own"
          : "the words name nothing on a screen";
  const design: RouteChoice = { needed: touches === "screen" || !!f.designByDefault, why: designWhy };
  if (f.designByDefault) signals.push("design_by_default");
  return { touches, research: { needed: true, why: "research stays unless you say why the answer is already known" }, design, signals };
}

/**
 * The PO's route against the proposal. Absent route: null (the full path, as every idea before routes). A contradiction
 * is ROUTE_CONTRADICTS; a stage skipped without a reason is a missing field (the caller reports it with the others).
 */
export function decideRoute(input: { touches?: string; route?: RouteInput }, proposed: RouteProposal, miss: (field: string, hint: string) => void): RouteDecision | null {
  if (input.touches === undefined && input.route === undefined) return null;
  const touches = (input.touches ?? proposed.touches) as Touches;
  const choice = (s: OptionalStage): RouteChoice => {
    const c = input.route?.[s];
    if (!c || c.needed !== false) return { needed: true, why: c?.why?.trim() || null };
    const why = c.why?.replace(/\s+/g, " ").trim() || null;
    if (thin(why)) miss(`route.${s}.why`, s === "design" ? "why no screen needs designing, in the owner's words (e.g. «No cambia ninguna pantalla: completa los títulos de noche»)" : "why the answer is already known: a pinned decision, the code you read or an earlier idea");
    return { needed: false, why };
  };
  const research = choice("research");
  const design = choice("design");
  if (!design.needed && touches === "screen")
    throw new ToolError("ROUTE_CONTRADICTS", { field: "route.design", proposed, hint: "touches is screen: an idea that changes a screen goes through Design. Send design {needed: true}, or touches behaviour or internal if nothing on a screen changes" });
  // PLA-I111-6: under Design by default (the project's routes missed lately) skipping it also needs the code named.
  if (!design.needed && (proposed.touches === "screen" || proposed.signals.includes("design_by_default")) && !NAMES_CODE.test(design.why ?? ""))
    throw new ToolError("ROUTE_CONTRADICTS", {
      field: "route.design.why",
      proposed,
      hint: `Plania proposes Design for this idea (${proposed.design.why}). To skip Design, say in route.design.why what you read in the code that shows no screen changes, naming the files (e.g. «lib/catalog.ts and api/cron only; no page imports them»); else keep Design`,
    });
  const keep = ROUTE_OPTIONAL.filter((s) => (s === "research" ? research : design).needed);
  return { touches, research, design, route: routeWith(keep), proposed };
}
