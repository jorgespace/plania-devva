// PLA-I2-6: the words and checks of Ajustes' «Cómo arranca la app» and «Avanzado» sections (PUT …/settings/capture and
// …/settings/advanced, src/api/project-settings.ts). Each advanced field's sentence and default come from the server's
// one list of settings (src/mcp/settings-registry.ts); its label is here. Plain Spanish, pure, tested without a
// browser (test/settings-registry.test.ts). The server checks everything again.
// PLA-I2-10: the words are in AVANZADO_WORDS, in Spanish and English; ARRANQUE, AVANZADO_SECCION, AVANZADO_ETIQUETAS,
// OPCIONES and AUTOMATICO stay the Spanish ones (tests read them), and the view reads avanzadoWords().
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type AvanzadoEditor = "text" | "select" | "switch" | "number" | "env" | "json";
export type AvanzadoRead = { field: string; key: string; editor: AvanzadoEditor; options?: string[]; value: unknown; defecto: string; frase: string };
export type ArranqueRead = {
  start_command: string;
  port: number;
  install_command: string | null;
  ready_path: string | null;
  pages: { path: string; label: string }[];
  // PLA-290: the app's database commands (settings.capture.database).
  migrate_command?: string | null;
  seed_command?: string | null;
};

/** PLA-I99-12: the choice «Cómo entra una iniciativa a la copia de prueba» shows. Empty: the project has not chosen. */
export type Entrada = "" | "completa" | "por_paso";
export const ENTRADAS: readonly Entrada[] = ["", "completa", "por_paso"];

export const AVANZADO_WORDS = defineWords({
  es: {
    arranque: {
      titulo: "Cómo arranca la app",
      texto: "Plania arranca una copia de la app para probar cada entrega y tomarle fotos. Corrige aquí lo que adivinó mal.",
      vacio: "Todavía no sabe cómo arrancarla. Llénalo aquí, o usa «Configurar su app» en Máquinas para que lo adivine.",
      comando: { label: "Comando para arrancarla", hint: "{port} se cambia por el puerto libre." },
      puerto: { label: "Puerto", hint: "El primero que prueba; si está ocupado, usa el siguiente." },
      instalar: { label: "Comando para instalar (opcional)", hint: "Vacío: el que pida su archivo de dependencias." },
      lista: { label: "Dirección que responde cuando ya arrancó (opcional)", hint: "Vacía: /" },
      paginas: { label: "Páginas para las fotos", hint: "Una por línea: la dirección, un espacio y su nombre. Por ejemplo: /carrito Carrito" },
      migrar: { label: "Comando para preparar la base (opcional)", hint: "Corre las migraciones en una copia de la base. Vacío: la copia no tiene base propia." },
      sembrar: { label: "Comando para llenar la base de prueba (opcional)", hint: "Lo corre la revisión en una base vacía. Vacío: el script db:seed, seed o prisma:seed si existe." },
    },
    seccion: {
      titulo: "Avanzado",
      texto: "Lo que casi nunca hace falta tocar. Cada ajuste dice qué pasa si lo dejas como está.",
    },
    /** The label for each «Avanzado» field. A field the server sends with no label here shows its key. */
    etiquetas: {
      branch_pattern: "Forma de los nombres de rama",
      claim_from: "De dónde toman trabajo los agentes",
      auto_done: "Cerrar solo lo publicado",
      light_photos: "Fotos en Plania Light",
      team: "Minutos para «atorado»",
      identity: "Orden en las listas",
      resources: "Recursos por turnos",
      quotas: "Límites diarios",
      maquinas: "Comandos de la base de la app",
      qa: "Otros ajustes de QA",
      velocidad: "Velocidad al construir",
      sealed: "Trabajo encerrado",
      crew: "Quién trabaja en el proyecto",
    } as Record<string, string>,
    opciones: {
      backlog: "De lo pendiente",
      ready: "Solo de lo listo",
      env: "El entorno corre el cambio",
      branch: "La rama publicada lo tiene",
      roles: "Los diez puestos",
      functions: "Cuatro funciones",
    } as Record<string, string>,
    automatico: "Automático",
    // PLA-I99-12 (ADR 0022): how an initiative goes into the test copy, the one part of «Velocidad al construir» with a
    // control of its own (settings.velocidad.una_rama). The rest stays in the expert editor under it.
    entrada: {
      label: "Cómo entra una iniciativa a la copia de prueba",
      texto: "Completa: sus pasos se construyen uno tras otro en el mismo lugar, apruebas cada uno sin que entre nada, y la iniciativa entra una sola vez al final, después de su revisión completa. Paso por paso: cada paso entra por separado en cuanto lo apruebas. Solo cambia las iniciativas que todavía no empiezan.",
      opciones: { "": "Automático (completa, al final)", completa: "Completa, una sola vez al final", por_paso: "Paso por paso" } as Record<Entrada, string>,
      experto: "Modo experto",
    },
    porDefecto: (defecto: string) => `Si lo dejas vacío: ${defecto}`,
    minutos: "Un número entero de minutos, de 1 a 1440.",
    // «Orden en las listas» is a place in a list, not minutes (canvas note ajustes-hallazgos).
    orden: "Un número entero: el lugar del proyecto en las listas, menor primero.",
    variable: "Va el NOMBRE de la variable (mayúsculas, números y _), nunca la llave.",
    objeto: "Va un objeto entre llaves { }.",
    objetoMalo: "No es un objeto válido: revisa comas y comillas.",
    paginaInicial: "/ Inicio",
    sinComando: "Falta el comando para arrancarla.",
    puertoMalo: "El puerto va de 1024 a 65535.",
    direccionMala: "La dirección empieza con /.",
    paginasMalas: "Entre 1 y 12 páginas, una por línea: la dirección (empieza con /), un espacio y su nombre.",
    sembrarSinMigrar: "Para llenar la base de prueba, primero escribe el comando para prepararla.",
    comandoLargo: "Cada comando cabe en 300 caracteres.",
    secreto: "No se guardó: eso parece una llave o una contraseña. Aquí nunca va su valor; guárdala en una variable y escribe su nombre.",
    noVariable: "No se guardó: va el nombre de la variable (mayúsculas, números y _), nunca la llave.",
    capturaMala: "No se guardó: revisa el comando, el puerto y las páginas (cada dirección empieza con /).",
  },
  en: {
    arranque: {
      titulo: "How the app starts",
      texto: "Plania starts a copy of the app to test each delivery and take pictures of it. Fix here what it guessed wrong.",
      vacio: "It doesn't know how to start it yet. Fill it in here, or use «Set up its app» in Machines so it guesses.",
      comando: { label: "Command to start it", hint: "{port} is replaced by the free port." },
      puerto: { label: "Port", hint: "The first one it tries; if it is taken, it uses the next." },
      instalar: { label: "Command to install (optional)", hint: "Empty: the one its dependency file asks for." },
      lista: { label: "Address that answers once it has started (optional)", hint: "Empty: /" },
      paginas: { label: "Pages for the pictures", hint: "One per line: the address, a space and its name. For example: /cart Cart" },
      migrar: { label: "Command to prepare the database (optional)", hint: "Runs the migrations on a copy of the database. Empty: the copy has no database of its own." },
      sembrar: { label: "Command to fill the test database (optional)", hint: "The check-up runs it on an empty database. Empty: the db:seed, seed or prisma:seed script if there is one." },
    },
    seccion: {
      titulo: "Advanced",
      texto: "What almost never needs touching. Each setting says what happens if you leave it as it is.",
    },
    etiquetas: {
      branch_pattern: "Shape of branch names",
      claim_from: "Where agents take work from",
      auto_done: "Close only what is published",
      light_photos: "Pictures on Plania Light",
      team: "Minutes until «stuck»",
      identity: "Order in the lists",
      resources: "Resources by turns",
      quotas: "Daily limits",
      maquinas: "Commands for the app's database",
      qa: "Other QA settings",
      velocidad: "Building speed",
      sealed: "Shut-in work",
      crew: "Who works on the project",
    },
    opciones: {
      backlog: "From what is pending",
      ready: "Only from what is ready",
      env: "The environment runs the change",
      branch: "The published branch has it",
      roles: "The ten seats",
      functions: "Four functions",
    },
    automatico: "Automatic",
    entrada: {
      label: "How an initiative goes into the test copy",
      texto: "Whole: its steps are built one after another in the same place, you approve each one without anything going in, and the initiative goes in once at the end, after its full review. Step by step: each step goes in by itself as soon as you approve it. It only changes initiatives that have not started yet.",
      opciones: { "": "Automatic (whole, at the end)", completa: "Whole, once at the end", por_paso: "Step by step" } as Record<Entrada, string>,
      experto: "Expert mode",
    },
    porDefecto: (defecto: string) => `If you leave it empty: ${defecto}`,
    minutos: "A whole number of minutes, from 1 to 1440.",
    orden: "A whole number: the project's place in the lists, lowest first.",
    variable: "It takes the variable's NAME (capitals, numbers and _), never the key.",
    objeto: "It takes an object between braces { }.",
    objetoMalo: "It is not a valid object: check commas and quotes.",
    paginaInicial: "/ Home",
    sinComando: "The command to start it is missing.",
    puertoMalo: "The port goes from 1024 to 65535.",
    direccionMala: "The address starts with /.",
    paginasMalas: "Between 1 and 12 pages, one per line: the address (starts with /), a space and its name.",
    sembrarSinMigrar: "To fill the test database, first write the command that prepares it.",
    comandoLargo: "Each command fits in 300 characters.",
    secreto: "Not saved: that looks like a key or a password. Its value never goes here; keep it in a variable and write its name.",
    noVariable: "Not saved: it takes the variable's name (capitals, numbers and _), never the key.",
    capturaMala: "Not saved: check the command, the port and the pages (each address starts with /).",
  },
});

/** These sections' words in the screen's language (or the one given). */
export const avanzadoWords = (language: Language = getLanguage()) => words(AVANZADO_WORDS, language);

export const ARRANQUE = AVANZADO_WORDS.es.arranque;
export const AVANZADO_SECCION = AVANZADO_WORDS.es.seccion;
/** The label for each «Avanzado» field. A field the server sends with no label here shows its key. */
export const AVANZADO_ETIQUETAS: Record<string, string> = AVANZADO_WORDS.es.etiquetas;
export const OPCIONES: Record<string, string> = AVANZADO_WORDS.es.opciones;
export const AUTOMATICO = AVANZADO_WORDS.es.automatico;

/** What holds while the field is empty, in the server's words. */
export const porDefecto = (f: Pick<AvanzadoRead, "defecto">, language: Language = getLanguage()): string => words(AVANZADO_WORDS, language).porDefecto(f.defecto);

/** What the field shows: a JSON value as indented text, a number or text as itself, nothing as empty. */
export function avanzadoTexto(f: Pick<AvanzadoRead, "editor" | "value">): string {
  if (f.value === null || f.value === undefined) return "";
  if (f.editor === "json") return JSON.stringify(f.value, null, 2);
  return String(f.value);
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** PLA-I99-12: what the project chose for how an initiative goes in, read from settings.velocidad as the server sent it. */
export function entradaDe(velocidad: unknown): Entrada {
  const v = isObj(velocidad) ? velocidad.una_rama : undefined;
  return v === true ? "completa" : v === false ? "por_paso" : "";
}

/** The settings.velocidad to save for a choice: every other part of it is kept; «Automático» takes the choice out, and
 *  an object left empty is null (the defaults come back). */
export function conEntrada(velocidad: unknown, choice: Entrada): Record<string, unknown> | null {
  const { una_rama: _old, ...rest } = isObj(velocidad) ? velocidad : {};
  const next = choice === "" ? rest : { ...rest, una_rama: choice === "completa" };
  return Object.keys(next).length ? next : null;
}

const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** The value to send for what the field holds, or an error line. Empty is null: the default comes back. The field
 *  tells two number editors apart: «Minutos para «atorado»» (team) takes 1 to 1440 minutes, «Orden en las listas»
 *  (identity) any whole number, as the server does (src/api/project-settings.ts). */
export function avanzadoValor(editor: AvanzadoEditor, text: string, language: Language = getLanguage(), field?: string): { ok: true; value: unknown } | { ok: false; aviso: string } {
  const w = words(AVANZADO_WORDS, language);
  const t = text.trim();
  if (!t) return { ok: true, value: null };
  switch (editor) {
    case "number": {
      const n = Number(t);
      if (field === "identity") return Number.isSafeInteger(n) ? { ok: true, value: n } : { ok: false, aviso: w.orden };
      return Number.isInteger(n) && n >= 1 && n <= 1440 ? { ok: true, value: n } : { ok: false, aviso: w.minutos };
    }
    case "env":
      return ENV_NAME.test(t) ? { ok: true, value: t } : { ok: false, aviso: w.variable };
    case "json":
      try {
        const v = JSON.parse(t) as unknown;
        return v && typeof v === "object" && !Array.isArray(v) ? { ok: true, value: v } : { ok: false, aviso: w.objeto };
      } catch {
        return { ok: false, aviso: w.objetoMalo };
      }
    case "switch":
      return { ok: true, value: t === "true" };
    default:
      return { ok: true, value: t };
  }
}

/** The pages field: one per line, «/path Label». */
export const paginasTexto = (pages: ArranqueRead["pages"]): string => pages.map((p) => `${p.path} ${p.label}`).join("\n");
export function paginas(text: string): { path: string; label: string }[] | null {
  const out: { path: string; label: string }[] = [];
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    const m = /^(\/\S*)\s+(.+)$/.exec(l);
    if (!m) return null;
    out.push({ path: m[1]!, label: m[2]!.trim().slice(0, 60) });
  }
  return out.length >= 1 && out.length <= 12 ? out : null;
}

export type ArranqueForm = { start_command: string; port: string; install_command: string; ready_path: string; pages: string; migrate_command: string; seed_command: string };
export const arranqueForm = (c: ArranqueRead | null, language: Language = getLanguage()): ArranqueForm => ({
  start_command: c?.start_command ?? "",
  port: c ? String(c.port) : "3000",
  install_command: c?.install_command ?? "",
  ready_path: c?.ready_path ?? "",
  pages: c ? paginasTexto(c.pages) : words(AVANZADO_WORDS, language).paginaInicial,
  migrate_command: c?.migrate_command ?? "",
  seed_command: c?.seed_command ?? "",
});

/** The body to send, or the line that says what is not right yet. */
export function arranqueBody(f: ArranqueForm, language: Language = getLanguage()): { ok: true; capture: ArranqueRead } | { ok: false; aviso: string } {
  const w = words(AVANZADO_WORDS, language);
  const start = f.start_command.trim();
  if (!start || start.length > 300) return { ok: false, aviso: w.sinComando };
  const port = Number(f.port.trim());
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { ok: false, aviso: w.puertoMalo };
  const ready = f.ready_path.trim();
  if (ready && !/^\/\S*$/.test(ready)) return { ok: false, aviso: w.direccionMala };
  const pages = paginas(f.pages);
  if (!pages) return { ok: false, aviso: w.paginasMalas };
  const migrate = f.migrate_command.trim();
  const seed = f.seed_command.trim();
  if (seed && !migrate) return { ok: false, aviso: w.sembrarSinMigrar };
  if (migrate.length > 300 || seed.length > 300 || f.install_command.trim().length > 300) return { ok: false, aviso: w.comandoLargo };
  return { ok: true, capture: { start_command: start, port, install_command: f.install_command.trim() || null, ready_path: ready || null, pages, migrate_command: migrate || null, seed_command: seed || null } };
}

/** Ajustes redesign (canvas board AjArranqueNoVale): every line that is not right yet, at once, each with the field it
 *  marks, in the order the form shows them. Saving needs none (arranqueBody says the same, one at a time). */
export type CampoArranque = keyof ArranqueForm;
export function arranqueAvisos(f: ArranqueForm, language: Language = getLanguage()): { campo: CampoArranque; aviso: string }[] {
  const w = words(AVANZADO_WORDS, language);
  const out: { campo: CampoArranque; aviso: string }[] = [];
  const start = f.start_command.trim();
  if (!start) out.push({ campo: "start_command", aviso: w.sinComando });
  const port = Number(f.port.trim());
  if (!Number.isInteger(port) || port < 1024 || port > 65535) out.push({ campo: "port", aviso: w.puertoMalo });
  const ready = f.ready_path.trim();
  if (ready && !/^\/\S*$/.test(ready)) out.push({ campo: "ready_path", aviso: w.direccionMala });
  if (f.seed_command.trim() && !f.migrate_command.trim()) out.push({ campo: "seed_command", aviso: w.sembrarSinMigrar });
  if (!paginas(f.pages)) out.push({ campo: "pages", aviso: w.paginasMalas });
  const largo = (["start_command", "install_command", "migrate_command", "seed_command"] as const).filter((k) => f[k].trim().length > 300);
  if (largo.length) out.push({ campo: largo[0]!, aviso: w.comandoLargo });
  return out;
}

/** The refusal lines these sections add to ajustesError; null for a code they do not own. */
export function avanzadoError(code: string | null, detail: Record<string, unknown> = {}, language: Language = getLanguage()): string | null {
  const w = words(AVANZADO_WORDS, language);
  if (code === "SECRET_VALUE") return w.secreto;
  if (code === "NOT_A_VARIABLE_NAME") return w.noVariable;
  if (code === "INVALID_FILTER" && typeof detail.field === "string" && detail.field.startsWith("settings.capture")) return w.capturaMala;
  return null;
}
