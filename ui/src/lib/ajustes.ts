// NEWPROJ-6: what the project's Ajustes view says and checks before sending (GET/PUT /api/company/projects/:slug/settings,
// src/api/project-settings.ts). Plain Spanish, pure, tested without a browser (test/newproj-6-settings.test.ts).
// The server checks everything again; these only keep a button off while a field cannot be right.
// PLA-I2-10: the words are in AJUSTES_WORDS, in Spanish and English; SECCIONES, LANZAMIENTO_CAMPOS, CONTEXTO and
// GUARDADO stay the Spanish ones (tests read them), and the view reads ajustesWords() for the screen's language.
import { githubWords } from "./nuevo-proyecto.js";
import { avanzadoError, type ArranqueRead, type AvanzadoRead } from "./ajustes-avanzado.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type AjustesCodigo = { repo_path: string | null; github_repo: string | null; no_code: boolean };
export type AjustesContextoId = "glossary" | "commands" | "map";
export type AjustesContexto = { id: AjustesContextoId; title: string; doc_id: string | null; version: number | null; markdown: string; template: string; updated_at?: string | null };
/** PLA-135: a doc of the project's library (its own docs other than the context notes, the prompts and the packs). */
export type AjustesDoc = { id: string; title: string; version: number; updated_at: string; first: string };
export type Ajustes = {
  slug: string;
  title: string;
  version: number;
  code: AjustesCodigo;
  release: { from: string; into: string; env: string; mode: "command" | "merge"; prod_migrations?: "deploy" | "owner" | "none" | null } | null;
  // PLA-I99-2: an older server sends no when: every entry runs on every step.
  // PLA-I108-9 step_command: the quick form one step of a several-step initiative runs ({files}: what it changed).
  verify: { name: string; command: string; when?: "step" | "close"; step_command?: string }[];
  // PLA-I74-9: the host's production build QA runs by default (src/runner/build-step.ts); an older server sends none.
  build?: { command: string | null; source: "vercel.json" | "vercel-build" | "build" | null; on: boolean; in_list: boolean; off_reason: string | null };
  preview_url: string | null;
  plan_approval: boolean;
  context: AjustesContexto[];
  library?: AjustesDoc[];
  // PLA-I2-6: «Cómo arranca la app» and «Avanzado» (@/lib/ajustes-avanzado).
  capture: ArranqueRead | null;
  avanzado: AvanzadoRead[];
};

export const AJUSTES_WORDS = defineWords({
  es: {
    secciones: {
      pruebas: { titulo: "Lo que QA comprueba", texto: "Un comando por línea, en orden. Los de «En cada paso» corren con cada entrega; los de «Al cerrar la iniciativa», una sola vez cuando se entrega el último paso. Si uno falla, el trabajo vuelve a Taller." },
      // PLA-132: the address and the release step are in Despliegue now.
      vista: { titulo: "Planes", texto: "Si un plan del PO espera tu «Sí, empiecen» antes de crear sus tickets. Dónde está el código, cómo se publica y la dirección de la app están en Despliegue." },
      // Ajustes redesign: the same sentence with «Despliegue» as a link (canvas board AjPlanes).
      vistaEnlace: { antes: "Si un plan del PO espera tu «Sí, empiecen» antes de crear sus tickets. Dónde está el código, cómo se publica y la dirección de la app están en ", enlace: "Despliegue", despues: "." },
      // PLA-I86-10: the asking levels per kind of work (ui/src/components/corriente/cuando-pregunta.tsx).
      pregunta: { titulo: "Cuándo me pregunta", texto: "Por tipo de trabajo, cuándo te llega una entrega para que la aceptes." },
      contexto: { titulo: "Contexto del equipo", texto: "Tres notas que cada corrida lee al empezar. Se crean de una plantilla y se editan aquí." },
      // PLA-I3-2: Borrar left the project's bar; it opens from here (the same sheet, which asks for the name and the code).
      borrar: { titulo: "Borrar el proyecto", texto: "Se borra su plan en Plania; su código y su repositorio se quedan. Antes de borrar te pido su nombre y tu código." },
    },
    /** The button of Ajustes' last section, which opens Borrar proyecto's sheet. */
    borrarBoton: (title: string) => `Borrar ${title}`,
    contexto: {
      glossary: { titulo: "Glosario", para: "Las palabras del proyecto y lo que significan aquí." },
      commands: { titulo: "Comandos", para: "Cómo instalar, correr y probar el proyecto, y qué se ve cuando funcionó." },
      map: { titulo: "Mapa", para: "Dónde está cada cosa en el código." },
    } as Record<AjustesContextoId, { titulo: string; para: string }>,
    guardado: "Guardado.",
    demasiados: "Caben 8 comandos como máximo.",
    muyLargo: "Cada comando cabe en 300 caracteres.",
    noExiste: "No existe todavía.",
    vacio: "Existe, pero está vacío: el equipo no lo lee.",
    lineas: (n: number) => (n === 1 ? "Existe: 1 línea." : `Existe: ${n} líneas.`),
    carpeta: (path: string) => `la carpeta ${path}`,
    esaCarpeta: "esa carpeta",
    folderMissing: (folder: string) => `No se guardó: ${folder} no existe en esta máquina. Revisa la ruta, o créala con «Preparar el código».`,
    notGit: (folder: string) => `No se guardó: ${folder} tiene archivos pero no es un repositorio. Plania no toca una carpeta con archivos: elige la carpeta del código o una vacía.`,
    noOrigin: (folder: string) => `No se guardó: ${folder} no está conectada a GitHub. «Preparar el código» crea su repositorio en GitHub con tu cuenta.`,
    originUnreachable: (folder: string) => `No se guardó: no pude leer el repositorio en GitHub de ${folder}. Revisa en «Qué le falta» (en Máquina) que GitHub tenga la sesión iniciada.`,
    noStartBranch: "No se guardó: el repositorio en GitHub no tiene la rama de trabajo. «Crear la rama de trabajo» la crea desde la rama principal.",
    stale: "No se guardó: esto cambió mientras lo editabas. Recarga para ver lo último y vuelve a hacer tu cambio.",
    docExists: "No se guardó: esta nota ya existe. Recarga para editarla.",
    docNotFound: "No se guardó: esa nota ya no está. Recarga la página.",
    projectNotFound: "No se guardó: el proyecto ya no está.",
    release: "No se guardó: revisa las ramas (deben ser distintas) y el nombre del entorno.",
    qa: "No se guardó: revisa los comandos (hasta 8, de 300 caracteres cada uno).",
    invalid: "No se guardó: algún valor no es válido.",
    githubRepo: "No se guardó: el repositorio de GitHub se escribe como dueño/nombre.",
    repoPath: "No se guardó: la carpeta va con su ruta completa, empezando con / o con ~/.",
    noCode: "No se guardó: elige solo una opción para el código.",
    noAnswer: "No se guardó: no hubo respuesta. Si la máquina está dormida, intenta al despertar.",
    other: "No se guardó. Recarga la página y vuelve a intentar.",
  },
  en: {
    secciones: {
      pruebas: { titulo: "What QA checks", texto: "One command per line, in order. «On every step» ones run with each delivery; «At the initiative's close» ones run once, when the last step is delivered. If one fails, the work goes back to Taller." },
      vista: { titulo: "Plans", texto: "Whether a plan from the PO waits for your «Yes, go ahead» before it makes its tickets. Where the code is, how it is released and the app's address are in Deploy." },
      vistaEnlace: { antes: "Whether a plan from the PO waits for your «Yes, go ahead» before it makes its tickets. Where the code is, how it is released and the app's address are in ", enlace: "Deploy", despues: "." },
      pregunta: { titulo: "When I am asked", texto: "Per kind of work, when a delivery reaches you for you to accept it." },
      contexto: { titulo: "Team context", texto: "Three notes every run reads when it starts. They are made from a template and edited here." },
      borrar: { titulo: "Delete the project", texto: "Its plan in Plania is deleted; its code and its repository stay. Before deleting I ask for its name and your code." },
    },
    borrarBoton: (title: string) => `Delete ${title}`,
    contexto: {
      glossary: { titulo: "Glossary", para: "The project's words and what they mean here." },
      commands: { titulo: "Commands", para: "How to install, run and test the project, and what you see when it worked." },
      map: { titulo: "Map", para: "Where each thing is in the code." },
    },
    guardado: "Saved.",
    demasiados: "8 commands at most.",
    muyLargo: "Each command fits in 300 characters.",
    noExiste: "It doesn't exist yet.",
    vacio: "It exists, but it is empty: the team doesn't read it.",
    lineas: (n: number) => (n === 1 ? "It exists: 1 line." : `It exists: ${n} lines.`),
    carpeta: (path: string) => `the folder ${path}`,
    esaCarpeta: "that folder",
    folderMissing: (folder: string) => `Not saved: ${folder} doesn't exist on this machine. Check the path, or create it with «Prepare the code».`,
    notGit: (folder: string) => `Not saved: ${folder} has files but is not a repository. Plania doesn't touch a folder with files: choose the code's folder or an empty one.`,
    noOrigin: (folder: string) => `Not saved: ${folder} is not connected to GitHub. «Prepare the code» creates its repository on GitHub with your account.`,
    originUnreachable: (folder: string) => `Not saved: I couldn't read the GitHub repository of ${folder}. Check in «What's missing» (in Machine) that GitHub is signed in.`,
    noStartBranch: "Not saved: the GitHub repository doesn't have the working branch. «Create the working branch» creates it from the main branch.",
    stale: "Not saved: this changed while you were editing it. Reload to see the latest and make your change again.",
    docExists: "Not saved: this note already exists. Reload to edit it.",
    docNotFound: "Not saved: that note is gone. Reload the page.",
    projectNotFound: "Not saved: the project is gone.",
    release: "Not saved: check the branches (they must be different) and the environment name.",
    qa: "Not saved: check the commands (up to 8, of 300 characters each).",
    invalid: "Not saved: some value is not valid.",
    githubRepo: "Not saved: the GitHub repository is written as owner/name.",
    repoPath: "Not saved: the folder goes with its full path, starting with / or ~/.",
    noCode: "Not saved: choose only one option for the code.",
    noAnswer: "Not saved: no answer came back. If the machine is asleep, try again when it wakes.",
    other: "Not saved. Reload the page and try again.",
  },
});

/** The view's words in the screen's language (or the one given). */
export const ajustesWords = (language: Language = getLanguage()) => words(AJUSTES_WORDS, language);

export const SECCIONES = AJUSTES_WORDS.es.secciones;
/** PLA-I3-2: the button of Ajustes' last section, which opens Borrar proyecto's sheet. */
export const borrarBoton = (title: string, language: Language = getLanguage()): string => words(AJUSTES_WORDS, language).borrarBoton(title);

/** Ajustes redesign: QA's list is one row per command (canvas board AjQA). A row keeps its own «cuándo corre» and quick
 *  command while its text changes. */
export type FilaComando = { id: number; cmd: string; cuando: Cuando; rapido: string };
/** The rows the list starts with, from what was saved. */
export const filasIniciales = (verify: Ajustes["verify"]): FilaComando[] => {
  const cuando = cuandoInicial(verify);
  const rapido = rapidoInicial(verify);
  return verify.map((v, i) => ({ id: i + 1, cmd: v.command, cuando: cuando[v.command] ?? "step", rapido: rapido[v.command] ?? "" }));
};
/** At most 8 rows: «+ Añadir un comando» turns off there. */
export const MAX_COMANDOS = 8;
/** What the rows save: an empty row is not saved, two equal rows save as one (the first one's choices win). */
export function filasGuardar(filas: FilaComando[]): { cmds: string[]; cuando: Record<string, Cuando>; rapido: Record<string, string> } {
  const cmds: string[] = [];
  const cuando: Record<string, Cuando> = {};
  const rapido: Record<string, string> = {};
  for (const f of filas) {
    const c = f.cmd.trim();
    if (!c || cmds.includes(c)) continue;
    cmds.push(c);
    cuando[c] = f.cuando;
    if (f.rapido) rapido[c] = f.rapido;
  }
  return { cmds, cuando, rapido };
}

// PLA-I108-9 quick: on every step, but only what the step changed (the whole command runs once, at the end).
export type Cuando = "step" | "quick" | "close";
/** PLA-I99-2: when each command of the list runs, from what was saved; a new line runs on every step. */
export const cuandoInicial = (verify: Ajustes["verify"]): Record<string, Cuando> =>
  Object.fromEntries(verify.flatMap((v): [string, Cuando][] => (v.when === "close" ? [[v.command, "close"]] : v.step_command ? [[v.command, "quick"]] : [])));

// PLA-I108-9: the quick forms offered before «Modo experto». {files} is where the step's changed files go.
export type FormaRapida = "vitest" | "jest" | "eslint" | "mismo";
export const FORMAS_RAPIDAS: FormaRapida[] = ["vitest", "jest", "eslint", "mismo"];
/** How this command's project runs a tool: through pnpm, yarn or npx. */
const correCon = (command: string): string => (/^\s*pnpm\b/.test(command) ? "pnpm exec" : /^\s*yarn\b/.test(command) ? "yarn" : "npx");
/** The quick command a preset stands for, for this line of the list. */
export function formaRapida(forma: FormaRapida, command: string): string {
  if (forma === "vitest") return `${correCon(command)} vitest related --run {files}`;
  if (forma === "jest") return `${correCon(command)} jest --findRelatedTests {files}`;
  if (forma === "eslint") return `${correCon(command)} eslint {files}`;
  return `${command.trim()} {files}`;
}
/** The preset a line starts with when «solo lo que cambió» is chosen: the tool its command names, else the same command. */
export const formaSugerida = (command: string): FormaRapida => (/\bvitest\b/.test(command) ? "vitest" : /\bjest\b/.test(command) ? "jest" : /\b(eslint|lint)\b/.test(command) ? "eslint" : "mismo");
/** Which preset a saved quick command is, or "otro" (written in «Modo experto»). */
export const formaDe = (command: string, quick: string): FormaRapida | "otro" => FORMAS_RAPIDAS.find((f) => formaRapida(f, command) === quick.trim()) ?? "otro";
/** The quick commands as saved, per line of the list. */
export const rapidoInicial = (verify: Ajustes["verify"]): Record<string, string> => Object.fromEntries(verify.filter((v) => v.when !== "close" && v.step_command).map((v) => [v.command, v.step_command!]));
/** What the save sends as quick: the quick command of every line that checks only what changed. */
export const soloLoCambiado = (cmds: string[], cuando: Record<string, Cuando>, rapido: Record<string, string>): Record<string, string> =>
  Object.fromEntries(cmds.filter((c) => cuando[c] === "quick" && rapido[c]?.trim()).map((c) => [c, rapido[c]!.trim()]));
/** Why a quick command cannot be saved, or null: it has to say where the files go. */
export const rapidoAviso = (cmds: string[], cuando: Record<string, Cuando>, rapido: Record<string, string>): "falta" | "largo" | null =>
  cmds.some((c) => cuando[c] === "quick" && !rapido[c]?.trim()) ? "falta" : cmds.some((c) => cuando[c] === "quick" && (rapido[c]?.length ?? 0) > 300) ? "largo" : null;
/** The commands of the list as typed that run at the initiative's close (what the save sends as close). */
export const alCerrar = (cmds: string[], cuando: Record<string, Cuando>): string[] => cmds.filter((c) => cuando[c] === "close");

/** Why the list cannot be saved as it is, or null. */
export function comandosAviso(cmds: string[], language: Language = getLanguage()): string | null {
  const w = words(AJUSTES_WORDS, language);
  if (cmds.length > 8) return w.demasiados;
  if (cmds.some((c) => c.length > 300)) return w.muyLargo;
  return null;
}

export const CONTEXTO: Record<AjustesContextoId, { titulo: string; para: string }> = AJUSTES_WORDS.es.contexto;

/** One line on a context doc: missing, empty, or how long it is. */
export function contextoEstado(c: Pick<AjustesContexto, "doc_id" | "markdown">, language: Language = getLanguage()): string {
  const w = words(AJUSTES_WORDS, language);
  if (!c.doc_id) return w.noExiste;
  const lines = c.markdown.trim() ? c.markdown.trim().split("\n").length : 0;
  if (lines === 0) return w.vacio;
  return w.lineas(lines);
}

export const GUARDADO = AJUSTES_WORDS.es.guardado;

/** The refusal line for any save in the view: the server's code and detail, or null when no answer came back. */
export function ajustesError(code: string | null, detail: Record<string, unknown> = {}, language: Language = getLanguage()): string {
  const w = words(AJUSTES_WORDS, language);
  const folder = typeof detail.path === "string" && detail.path ? w.carpeta(detail.path) : w.esaCarpeta;
  const nuevo = avanzadoError(code, detail, language);
  if (nuevo) return nuevo;
  switch (code) {
    // PLA-I2-5: the fix is «Preparar el código» or «Crear la rama de trabajo», just below in the same block.
    case "REPO_FOLDER_MISSING":
      return w.folderMissing(folder);
    case "REPO_NOT_GIT":
      return w.notGit(folder);
    case "REPO_NO_ORIGIN":
      return w.noOrigin(folder);
    case "REPO_ORIGIN_UNREACHABLE":
      return w.originUnreachable(folder);
    case "REPO_NO_START_BRANCH":
      return w.noStartBranch;
    case "REPO_GITHUB_NO_GH":
    case "REPO_GITHUB_SIGNED_OUT":
    case "REPO_GITHUB_NOT_FOUND":
    case "REPO_GITHUB_NO_WRITE":
    case "REPO_GITHUB_FAILED":
      // The GitHub lines are githubWords' (./nuevo-proyecto.ts), shared with the new-project sheet.
      return githubWords(code, "save", language)!;
    case "STALE_VERSION":
      return w.stale;
    case "DOC_EXISTS":
      return w.docExists;
    case "DOC_NOT_FOUND":
      return w.docNotFound;
    case "PROJECT_NOT_FOUND":
      return w.projectNotFound;
    case "INVALID_FILTER":
      if (typeof detail.field === "string" && detail.field.startsWith("settings.release")) return w.release;
      if (typeof detail.field === "string" && detail.field.startsWith("settings.qa")) return w.qa;
      return w.invalid;
    case "INVALID_BODY":
      if (detail.field === "github_repo") return w.githubRepo;
      if (detail.field === "repo_path") return w.repoPath;
      if (detail.field === "no_code") return w.noCode;
      return w.invalid;
    case null:
      return w.noAnswer;
    default:
      return w.other;
  }
}
