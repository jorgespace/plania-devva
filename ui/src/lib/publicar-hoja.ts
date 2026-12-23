// Publicar as one big sheet (canvas «Publicar · la herramienta nueva», approved 2026-12-21). It still opens over the
// project, like every sheet, but shows exactly what goes out: the path (copia de prueba → versión principal → en
// línea), every step by what was asked, each with its sentence, the screens it touches, its tests and its photo
// (opened large), the changes that came from outside Plania, and a short list of what is already in order. The pure
// part: components/corriente/publicar-hoja.tsx draws what these return; test/publicar-hoja.test.ts feeds plain objects.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import { reelFoto, type Foto } from "./fotos-cambio.js";
import { hostName, type DeployHostLike, type PublishInitiative } from "./publicar.js";

export type ReleaseStepRead = { key: string; frase: string | null; where: string[]; se_ve: boolean | null; tests: { pass: number; total: number } | null };
type ReelLike = { key: string; title: string; label: string; image_url: string; part?: { x: number; y: number; w: number; h: number } | null; width?: number | null; height?: number | null };

export type HojaStep = { key: string; title: string; frase: string | null; where: string[]; seVe: boolean | null; tests: { pass: number; total: number } | null; foto: Foto | null };
export type HojaGroup = { key: string; title: string | null; steps: HojaStep[] };
export type HojaOutside = { id: string; title: string; reviewed: boolean };

export const PUBLICAR_HOJA_WORDS = defineWords({
  es: {
    lead: (n: number, where: string) => `${n === 1 ? "1 cambio pasa" : `${n} cambios pasan`} a ${where}. Esto es lo que verá quien use la app.`,
    leadPlain: (n: number) => `${n === 1 ? "1 cambio pasa" : `${n} cambios pasan`} a la versión principal.`,
    production: "producción",
    whatGoes: "Qué se publica",
    loose: "Cambios sueltos",
    outside: "Fuera de Plania",
    stepOf: (i: number, n: number) => `Cambio ${i} de ${n}`,
    whereSeen: "Dónde se ve",
    tested: "Cómo se probó",
    testsLine: (pass: number, total: number) => (pass === total ? `${total} de ${total} pruebas en verde` : `${pass} de ${total} pruebas en verde`),
    noTests: "Sin pruebas registradas",
    noScreen: "No cambia ninguna pantalla: no hay foto que mirar.",
    noPhoto: "Este cambio cambia la pantalla, pero no trae foto.",
    seeLarge: "Ver en grande",
    partMarked: "El recuadro marca lo que cambió.",
    openStep: "Ver la ficha del paso",
    outsideNoPhoto: "No hay foto: este cambio no pasó por la copia de prueba de Plania.",
    outsideWhy: "Llegó a GitHub sin pasar por Plania.",
    outsideReviewed: "Lo hizo otro paso de Plania.",
    route: {
      copy: "Copia de prueba",
      copySub: "Lo que aprobaste",
      main: "Versión principal",
      mainSub: (n: number) => `Recibe ${n === 1 ? "el cambio" : `los ${n} cambios`} al publicar`,
      live: (host: string) => `En línea con ${host}`,
      liveSub: "Lo pone solo; Plania mira hasta verlo",
      liveUnwatched: (host: string) => `En línea con ${host}`,
      liveUnwatchedSub: "Plania no ve ese despliegue: míralo allí",
      branch: "Sin despliegue",
      branchSub: "Queda publicado en la versión principal",
      prod: "Producción",
      prodSub: "Según tu despliegue",
    },
    inOrder: "Antes de publicar · todo en orden",
    toLook: "Antes de publicar",
    checks: {
      accepted: (n: number) => (n === 1 ? "El cambio está aceptado" : `Los ${n} cambios están aceptados`),
      tests: (n: number) => (n === 1 ? "Pruebas en verde en el cambio" : `Pruebas en verde en los ${n} cambios`),
      noData: "Los datos de la gente no cambian",
      host: (host: string) => `${host} lo pone en línea solo`,
      allSeen: "Todo lo que sale pasó por Plania",
    },
    howLong: "Puedes cerrar esto mientras publica: Plania sigue mirando y te avisa en Te toca.",
    publishN: (n: number) => (n === 1 ? "Publicar 1 cambio" : `Publicar ${n} cambios`),
    prev: "Foto anterior",
    next: "Foto siguiente",
    photoOf: (i: number, n: number) => `${i} de ${n}`,
  },
  en: {
    lead: (n: number, where: string) => `${n === 1 ? "1 change goes" : `${n} changes go`} to ${where}. This is what the app's users will see.`,
    leadPlain: (n: number) => `${n === 1 ? "1 change goes" : `${n} changes go`} to the main version.`,
    production: "production",
    whatGoes: "What goes out",
    loose: "Single changes",
    outside: "From outside Plania",
    stepOf: (i: number, n: number) => `Change ${i} of ${n}`,
    whereSeen: "Where it shows",
    tested: "How it was tested",
    testsLine: (pass: number, total: number) => `${pass} of ${total} tests green`,
    noTests: "No tests recorded",
    noScreen: "It changes no screen: there is no picture to look at.",
    noPhoto: "This change touches the screen but brings no picture.",
    seeLarge: "See it large",
    partMarked: "The frame marks what changed.",
    openStep: "Open the step",
    outsideNoPhoto: "No picture: this change did not go through Plania's test copy.",
    outsideWhy: "It reached GitHub without going through Plania.",
    outsideReviewed: "Another Plania step made it.",
    route: {
      copy: "Test copy",
      copySub: "What you approved",
      main: "Main version",
      mainSub: (n: number) => `Gets ${n === 1 ? "the change" : `the ${n} changes`} on release`,
      live: (host: string) => `Live on ${host}`,
      liveSub: "It deploys by itself; Plania watches until it is live",
      liveUnwatched: (host: string) => `Live on ${host}`,
      liveUnwatchedSub: "Plania cannot see that deploy: check it there",
      branch: "No deploy",
      branchSub: "The main version is the release",
      prod: "Production",
      prodSub: "As your deploy does it",
    },
    inOrder: "Before releasing · all in order",
    toLook: "Before releasing",
    checks: {
      accepted: (n: number) => (n === 1 ? "The change is accepted" : `The ${n} changes are accepted`),
      tests: (n: number) => (n === 1 ? "Tests green on the change" : `Tests green on all ${n} changes`),
      noData: "People's data does not change",
      host: (host: string) => `${host} puts it live by itself`,
      allSeen: "Everything going out went through Plania",
    },
    howLong: "You can close this while it releases: Plania keeps watching and tells you in Your turn.",
    publishN: (n: number) => (n === 1 ? "Release 1 change" : `Release ${n} changes`),
    prev: "Previous picture",
    next: "Next picture",
    photoOf: (i: number, n: number) => `${i} of ${n}`,
  },
});

export const publicarHojaWords = (language: Language = getLanguage()) => words(PUBLICAR_HOJA_WORDS, language);

/** The steps the release ships, by the open initiative each belongs to (in the release's order), the rest as one group
 * of single changes; each with what the server says of it and its photo from the reel. Then the changes no ticket
 * here names (merged outside Plania, or by another task), unreviewed first. */
export function publishSheet(
  r: { tickets: { key: string; title: string }[]; steps?: ReleaseStepRead[]; reel?: ReelLike[]; extra?: { title: string; reviewed: boolean }[] },
  initiatives: PublishInitiative[] = [],
): { groups: HojaGroup[]; outside: HojaOutside[]; steps: HojaStep[] } {
  const owner = new Map<string, PublishInitiative>();
  for (const i of initiatives) for (const t of i.tickets) owner.set(t.key, i);
  const info = new Map((r.steps ?? []).map((s) => [s.key, s]));
  const reel = new Map<string, ReelLike>();
  for (const x of r.reel ?? []) if (!reel.has(x.key)) reel.set(x.key, x);
  const groups: HojaGroup[] = [];
  const byKey = new Map<string, HojaGroup>();
  const LOOSE = "";
  for (const t of r.tickets) {
    const s = info.get(t.key);
    const ph = reel.get(t.key);
    const step: HojaStep = { key: t.key, title: t.title, frase: s?.frase ?? null, where: s?.where ?? [], seVe: s?.se_ve ?? null, tests: s?.tests ?? null, foto: ph ? reelFoto(ph) : null };
    const ini = owner.get(t.key);
    const gk = ini?.key ?? LOOSE;
    let g = byKey.get(gk);
    if (!g) {
      g = { key: gk || "sueltos", title: ini?.title ?? null, steps: [] };
      byKey.set(gk, g);
      groups.push(g);
    }
    g.steps.push(step);
  }
  // Initiatives first, the single changes after them.
  groups.sort((a, b) => Number(a.title === null) - Number(b.title === null));
  const extra = r.extra ?? [];
  const outside = extra.map((x, i) => ({ id: `x${i}`, title: x.title, reviewed: x.reviewed })).sort((a, b) => Number(a.reviewed) - Number(b.reviewed));
  return { groups, outside, steps: groups.flatMap((g) => g.steps) };
}

/** The path a release takes, three stops: the test copy (done: the owner approved it), the main version (this click),
 * and where it goes live: a host Plania watches, a host it cannot see, no deploy at all, or nothing said. */
export function publishRoute(
  r: { tickets: unknown[]; extra?: unknown[]; by_branch?: boolean; deploy_host?: DeployHostLike | null; deploy_host_unread?: DeployHostLike | null },
  language: Language = getLanguage(),
): { key: "copy" | "main" | "live"; title: string; sub: string }[] {
  const w = words(PUBLICAR_HOJA_WORDS, language).route;
  const n = r.tickets.length + (r.extra?.length ?? 0);
  const live = r.deploy_host
    ? { title: w.live(hostName(r.deploy_host.provider)), sub: w.liveSub }
    : r.by_branch && r.deploy_host_unread
      ? { title: w.liveUnwatched(hostName(r.deploy_host_unread.provider)), sub: w.liveUnwatchedSub }
      : r.by_branch
        ? { title: w.branch, sub: w.branchSub }
        : { title: w.prod, sub: w.prodSub };
  return [
    { key: "copy", title: w.copy, sub: w.copySub },
    { key: "main", title: w.main, sub: w.mainSub(n) },
    { key: "live", ...live },
  ];
}

/** What is already in order, as short green lines. Only what is true and known: a list never claims what the release
 * does not say (no alerts read is not «sin alertas»), and anything that waits on the owner stays out of it (the sheet
 * says those in their own amber notices). */
export function publishChecks(
  r: { tickets: unknown[]; open_checks: number; before: number; migrations?: string[]; extra?: { reviewed: boolean }[]; deploy_host?: DeployHostLike | null },
  steps: HojaStep[],
  language: Language = getLanguage(),
): string[] {
  const w = words(PUBLICAR_HOJA_WORDS, language).checks;
  const out: string[] = [];
  if (r.tickets.length && r.open_checks === 0 && r.before === 0) out.push(w.accepted(r.tickets.length));
  const tested = steps.filter((s) => s.tests);
  // Each step's last QA lane runs the whole suite, so the counts are not added up: the chip says every tested step
  // passed, and each step's own count is in its detail.
  if (tested.length && tested.every((s) => s.tests!.pass === s.tests!.total)) out.push(w.tests(tested.length));
  if (!r.migrations?.length) out.push(w.noData);
  if (!(r.extra ?? []).some((x) => !x.reviewed)) out.push(w.allSeen);
  if (r.deploy_host) out.push(w.host(hostName(r.deploy_host.provider)));
  return out;
}
