// PLA-I68-6: Camino's environments, any number. Pure helpers and words for the screen (test/i68-6-entornos.test.ts):
// a new environment of a kind, the variables an environment lacks (names only), what each service can do and what its
// rollback restores, what Publicar will do with production's database settings, and the freeze window.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import type { AcceptedWarning, CaminoEnv, CaminoRead, EnvData, EnvField, EnvKind, MigrateWhen, ProviderId } from "./camino-types.js";

export const KINDS: EnvKind[] = ["temporal", "permanente", "produccion", "versiones"];
export const MIGRATE_WHEN: MigrateWhen[] = ["build", "llegar", "mano"];
/** PLA-I79-2: the moments an environment's server really has. A host that builds (Vercel and the like) migrates in its
 * build or by hand; a service on this Mac is migrated by Plania after a release merges, or by hand. */
export function momentsFor(e: Pick<CaminoEnv, "server">): MigrateWhen[] {
  return e.server.provider === "mac_service" ? ["llegar", "mano"] : ["build", "mano"];
}
/** Services that list what a saved key opens (src/camino/envs.ts ADAPTERS). */
export const LISTABLE: ProviderId[] = ["vercel", "neon", "github_releases"];

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30) || "entorno";

export function newEnv(existing: CaminoEnv[], kind: EnvKind, name: string, branch: string): CaminoEnv {
  let id = slug(name);
  for (let i = 2; existing.some((e) => e.id === id); i++) id = `${slug(name)}-${i}`;
  const prod = kind === "produccion";
  return {
    id,
    name,
    kind,
    runs: kind === "temporal" ? { kind: "pr" } : kind === "versiones" ? { kind: "tags", pattern: "v*" } : { kind: "branch", branch },
    url: null,
    server: { provider: null, project: null, note: null },
    // PLA-I79-1: data starts unconfirmed; everything Plania fills in here is its guess until the owner changes it.
    database: kind === "versiones" ? null : { provider: null, name: null, data: "sin_confirmar", migrate_when: prod ? "build" : "llegar", sql_review: prod, approve_destructive: prod, backup: prod ? "dump" : "ninguna" },
    vars: [],
    health: { url: null, pages: [] },
    publisher: "owner",
    freeze: false,
    record: prod ? "prod" : null,
    assumed: kind === "versiones" ? ["runs", "freeze"] : ["runs", "when", "sql", "approve", "backup", "freeze"],
  };
}

/** PLA-I79-10: a production environment with no server yet: nothing is published anywhere, so it has no database,
 * checks or copy to talk about, and Resumen raises no production warning for it. */
export const notLiveYet = (e: Pick<CaminoEnv, "kind" | "server" | "record">, recs: { env: string; commit: string | null; deployed_at: string | null }[] = []): boolean => {
  if (e.kind !== "produccion" || e.server.provider) return false;
  // A record that says it runs something means it is published, even if nobody named the server here.
  const rec = e.record ? recs.find((x) => x.env === e.record) : null;
  return !rec?.commit && !rec?.deployed_at;
};

export const DATA_OPTS: EnvData[] = ["sin_confirmar", "falsos", "copia_real", "copia", "real"];

// ---- PLA-I79-1: where each value comes from
export type ValueSource = { kind: "detectado" | "elegido" | "supuesto"; from: string | null; at?: string | null };
export const FIELDS: EnvField[] = ["runs", "url", "server", "db", "data", "when", "sql", "approve", "backup", "health", "pages", "vars", "freeze"];

/** One comparable string per field (what the owner would see change). */
export function fieldValue(e: CaminoEnv, f: EnvField): string {
  const d = e.database;
  switch (f) {
    case "runs":
      return JSON.stringify(e.runs);
    case "url":
      return e.url ?? "";
    case "server":
      return `${e.server.provider ?? ""}|${e.server.project ?? ""}`;
    case "db":
      return d ? `${d.provider ?? ""}|${d.name ?? ""}|${(d as { port?: number | null }).port ?? ""}` : "none";
    case "data":
      return d?.data ?? "";
    case "when":
      return d?.migrate_when ?? "";
    case "sql":
      return String(!!d?.sql_review);
    case "approve":
      return String(!!d?.approve_destructive);
    case "backup":
      return d?.backup ?? "";
    case "health":
      return e.health.url ?? "";
    case "pages":
      return e.health.pages.join(",");
    case "vars":
      return e.vars.join(",");
    case "freeze":
      return String(e.freeze);
  }
}

/** An edit: the fields it changed are the owner's now, so they leave the assumed list. */
export function touch(prev: CaminoEnv, next: CaminoEnv): CaminoEnv {
  const was = prev.assumed ?? [];
  const assumed = was.filter((f) => fieldValue(prev, f) === fieldValue(next, f));
  return assumed.length === was.length && next.assumed === prev.assumed ? next : { ...next, assumed };
}

/** What Plania read that names a value (a file, a service): the value and where it was read. */
export type Detected = Partial<Record<EnvField, { value: string; from: string }>>;

/** The date of the last saved change of this environment in Historial (labels «Entornos: <name>»), or null. */
export function lastSaved(r: Pick<CaminoRead, "history">, name: string): string | null {
  const labels = [words(ENTORNOS_WORDS, "es").label(name), words(ENTORNOS_WORDS, "en").label(name)];
  return r.history.find((h) => labels.includes(h.label))?.at ?? null;
}

/** Detected beats everything when the value is the one read; then Plania's guess; then the owner's choice. Values that
 * are empty carry no source (there is nothing to believe). */
export function envSources(e: CaminoEnv, r: Pick<CaminoRead, "history" | "config">, detected: Detected = {}, language: Language = getLanguage()): Partial<Record<EnvField, ValueSource>> {
  const w = words(ENTORNOS_WORDS, language).src;
  const saved = r.config.source.envs === "camino";
  const at = saved ? lastSaved(r, e.name) : null;
  const out: Partial<Record<EnvField, ValueSource>> = {};
  for (const f of FIELDS) {
    const v = fieldValue(e, f);
    const empty = v === "" || v === "none" || v === "|" || v === "||" || (f === "data" && v === "sin_confirmar");
    const det = detected[f];
    if (det && det.value === v) out[f] = { kind: "detectado", from: det.from };
    else if (e.assumed?.includes(f)) out[f] = { kind: "supuesto", from: w.guess };
    else if (empty) continue;
    else out[f] = saved ? { kind: "elegido", from: w.you, at } : { kind: "elegido", from: w.settings };
  }
  return out;
}

/** PLA-I79-2: when the code on the environment's branch migrates, with the file and line that show it. A build script
 * that runs a migrate command is «build»; a workflow started by hand or docs that say so are «mano»; the copy on this
 * Mac is migrated by Plania after a release merges («llegar»). Null when nothing says. */
export function detectedWhen(e: CaminoEnv, r: Pick<CaminoRead, "discovery" | "settings">): { value: MigrateWhen; file: string | null; line: string | null } | null {
  if (!e.database) return null;
  if (e.server.provider === "mac_service" && e.kind !== "produccion" && r.settings.capture) return { value: "llegar", file: null, line: null };
  const branch = e.runs.kind === "branch" ? e.runs.branch : null;
  const facts = branch ? r.discovery?.repo?.[branch] : null;
  if (!facts?.ok) return null;
  const m = facts.migrate_in;
  // A build script is evidence only for a host that runs that build; a service on this Mac never does.
  if (m.build && e.server.provider !== "mac_service") return { value: "build", file: m.build.file, line: m.build.line };
  if (m.manual) return { value: "mano", file: m.manual.file, line: m.manual.line };
  return null;
}

/** Things read from this Mac or the environment's branch that name a value of the environment. */
export function detectedOf(e: CaminoEnv, r: Pick<CaminoRead, "discovery" | "settings">, language: Language = getLanguage()): Detected {
  const w = words(ENTORNOS_WORDS, language).src;
  const out: Detected = {};
  const own = r.discovery?.mac?.postgres?.own;
  const d = e.database;
  const at = r.discovery?.mac?.postgres?.own_at;
  if (own && d?.provider === "local_postgres" && d.name === own && (!at?.port || (d.port ?? 5432) === at.port || (d.port == null && at.port === 5432))) out.db = { value: fieldValue(e, "db"), from: w.envFile };
  const when = detectedWhen(e, r);
  if (when) out.when = { value: when.value, from: when.file ?? w.publicar };
  // PLA-I79-7: a health route the branch's code serves.
  const facts = e.runs.kind === "branch" ? r.discovery?.repo?.[e.runs.branch] : null;
  if (facts?.ok && e.health.url && facts.health.includes(e.health.url)) out.health = { value: e.health.url, from: w.code(e.runs.kind === "branch" ? e.runs.branch : "") };
  return out;
}

/** PLA-I79-7: the health route to suggest: the first one the branch's code serves, or null (never a made-up one). */
export function healthSuggestion(e: CaminoEnv, r: Pick<CaminoRead, "discovery">): string | null {
  const facts = e.runs.kind === "branch" ? r.discovery?.repo?.[e.runs.branch] : null;
  return facts?.ok ? (facts.health[0] ?? null) : null;
}

/** The pages to offer: El Probador's (marked when they need a session; production never gets those), "/" and the
 * ones the owner typed. */
export function pageChoices(e: CaminoEnv, r: Pick<CaminoRead, "settings">): { path: string; session: boolean; offered: boolean }[] {
  const session = new Set(r.settings.capture_session_pages ?? []);
  const prod = e.kind === "produccion";
  const all = [...new Set(["/", ...(r.settings.capture_pages ?? []), ...e.health.pages])];
  return all.map((path) => ({ path, session: session.has(path), offered: !(prod && session.has(path)) || e.health.pages.includes(path) }));
}
export const isPath = (s: string) => /^\/[^\s?#]{0,200}$/.test(s);

export type Evidence = { ok: true; table: string; total: number; test: number; other: number } | { ok: false; reason: string };
/** The line under «Datos»: counts only, and what they suggest against the data the environment says it has. */
export function evidenceLine(ev: Evidence, data: EnvData, language: Language = getLanguage()): { text: string; tone: "ok" | "warn" | "info" } {
  const w = words(ENTORNOS_WORDS, language).evidence;
  if (!ev.ok) return { text: ev.reason === "no_table" ? w.noTable : w.unreadable, tone: "info" };
  const text = w.counts(ev.total, ev.test, ev.other, ev.table);
  if (ev.total === 0) return { text: w.empty(ev.table), tone: "info" };
  if (ev.other > 0 && data === "falsos") return { text: `${text} ${w.notFake}`, tone: "warn" };
  if (ev.other > 0 && data === "sin_confirmar") return { text: `${text} ${w.looksReal}`, tone: "warn" };
  if (ev.other === 0 && data === "sin_confirmar") return { text: `${text} ${w.looksFake}`, tone: "info" };
  return { text, tone: "ok" };
}

// ---- PLA-I79-8: the variables the code reads
/** Set by the platform or the runtime, never by the owner. */
export const PLATFORM_VAR = /^(NODE_ENV|NEXT_RUNTIME|NEXT_PHASE|VERCEL|VERCEL_[A-Z0-9_]+|CI|PORT|HOSTNAME|HOME|PWD|TZ|NETLIFY|CONTEXT|DEPLOY_URL|URL|RENDER|RENDER_[A-Z0-9_]+|FLY_[A-Z0-9_]+|RAILWAY_[A-Z0-9_]+|CF_PAGES[A-Z0-9_]*|GITHUB_[A-Z0-9_]+|npm_[a-z_]+|NEXT_PUBLIC_VERCEL_[A-Z0-9_]+)$/;
/** Only tests and test tools read these. */
export const TEST_VAR = /^(E2E_[A-Z0-9_]+|PLAYWRIGHT_[A-Z0-9_]+|CYPRESS_[A-Z0-9_]+|VITEST[A-Z0-9_]*|JEST_[A-Z0-9_]+|[A-Z0-9_]*_TEST|[A-Z0-9_]*_DB_TEST|TEST_[A-Z0-9_]+)$/;
export type VarRow = { name: string; kind: "needed" | "test" | "platform" | "optional"; in_code: boolean; in_example: boolean; present: boolean | null; files: string[] };
/** The names the environment's branch reads in its code, with .env.example's, each marked: needed (shows «falta» when
 * the service lacks it), test-only, set by the platform, or optional (read with a fallback). present is null when there
 * is no service list to compare with. Names only. */
export function varsTable(e: CaminoEnv, r: Pick<CaminoRead, "discovery">, service: string[] | null): VarRow[] {
  const facts = e.runs.kind === "branch" ? r.discovery?.repo?.[e.runs.branch] : null;
  const code = facts?.ok ? facts.vars : [];
  const example = (facts?.ok ? facts.env_example : null) ?? r.discovery?.mac?.env_example ?? [];
  const names = [...new Set([...code.map((v) => v.name), ...example])].sort();
  return names.map((name) => {
    const c = code.find((v) => v.name === name);
    const kind: VarRow["kind"] = PLATFORM_VAR.test(name) ? "platform" : TEST_VAR.test(name) || c?.test_only ? "test" : c?.optional ? "optional" : "needed";
    return { name, kind, in_code: !!c, in_example: example.includes(name), present: service ? service.includes(name) : null, files: c?.files ?? [] };
  });
}

/** The .env.example names an environment lacks, and the ones it has; never a value. */
export function varsDiff(example: string[], present: string[]): { ok: string[]; missing: string[] } {
  return { ok: example.filter((n) => present.includes(n)), missing: example.filter((n) => !present.includes(n)) };
}

/** Who migrates production, as Publicar will read it (src/camino/prod.ts prodMigrationsFromEnv). */
export function whoMigrates(e: CaminoEnv): "deploy" | "owner" | "none" | null {
  if (!e.database) return "none";
  if (!e.database.provider) return null;
  const w = e.database.migrate_when;
  return w === "paso" || w === "build" || w === "llegar" ? "deploy" : w === "mano" ? "owner" : "none";
}

/** PLA-158 (F-25): the anchor of one part of an environment's editor, which opens Modo experto on it. */
export const envFocus = (env: string, part: "base" | "cuando"): string => `env-${env}-${part}`;

type DbSettings = NonNullable<CaminoEnv["database"]>;
/** PLA-158 (F-25), PLA-I79-2: production's «Usar lo recomendado». Each line is one value it writes, with its own state
 * (✓ when the environment already is that way). The moment is the one the branch's code shows (never one the host
 * lacks); when nothing shows it, that line is the owner's to pick and the patch leaves it alone. The service is the
 * environment's own, else a database service with a saved key. */
export type RecLine = { key: "provider" | "sql" | "approve" | "backup" | "when"; text: string; done: boolean };
export function prodRecommended(
  db: DbSettings,
  known: ProviderId | null = null,
  detected: { value: MigrateWhen; file: string | null } | null = null,
  language: Language = getLanguage(),
): { patch: Partial<DbSettings>; done: boolean; missing: "provider" | null; lines: RecLine[] } {
  const w = words(ENTORNOS_WORDS, language).rec;
  const provider = db.provider ?? known;
  // PLA-I79-9: the service's history and Plania's copy on this Mac before a release with migrations.
  const backup = "dump" as const;
  const patch: Partial<DbSettings> = { sql_review: true, approve_destructive: true, backup, ...(provider ? { provider } : {}), ...(detected ? { migrate_when: detected.value } : {}) };
  const lines: RecLine[] = [
    ...(db.provider ? [] : [{ key: "provider" as const, text: provider ? w.provider(provider) : w.pickDb, done: false }]),
    { key: "sql", text: w.sql, done: db.sql_review },
    { key: "approve", text: w.approve, done: db.approve_destructive },
    { key: "backup", text: w.backup, done: db.backup === "dump" },
    detected
      ? { key: "when", text: w.when(words(ENTORNOS_WORDS, language).whenOpts[detected.value].name, detected.file), done: db.migrate_when === detected.value }
      : { key: "when", text: w.whenPick, done: false },
  ];
  // The moment nobody can recommend does not hold the box open: the owner picks it below.
  const done = lines.every((l) => l.done || (l.key === "when" && !detected));
  return { patch, done, missing: provider ? null : "provider", lines };
}

// ---- PLA-I79-6: local databases by server and port
export type DbOption = { value: string; label: string; host: string; port: number; name: string; mine: boolean };
export const dbValue = (port: number, name: string) => `${port}/${name}`;
/** The local databases to pick from, host:port / name: this project's first, the others apart. A saved one the servers
 * no longer list stays, so the page never drops it. Plania's own server is port null when saved before I79. */
export function dbOptions(r: Pick<CaminoRead, "discovery">, saved: { name: string | null; port?: number | null } | null): { mine: DbOption[]; others: DbOption[]; current: string } {
  const pg = r.discovery?.mac.postgres;
  const servers = pg?.servers ?? (pg ? [{ host: "localhost", port: 5432, ok: pg.ok, plania: true, databases: pg.databases.map((name) => ({ name, mine: name === pg.own })) }] : []);
  const plania = servers.find((s) => s.plania) ?? servers[0];
  const all: DbOption[] = servers.flatMap((s) => s.databases.map((d) => ({ value: dbValue(s.port, d.name), label: `${s.host}:${s.port} / ${d.name}`, host: s.host, port: s.port, name: d.name, mine: d.mine })));
  const port = saved?.port ?? plania?.port ?? 5432;
  const current = saved?.name ? dbValue(port, saved.name) : "";
  if (current && !all.some((o) => o.value === current)) all.push({ value: current, label: `${plania?.host ?? "localhost"}:${port} / ${saved!.name}`, host: plania?.host ?? "localhost", port, name: saved!.name!, mine: true });
  return { mine: all.filter((o) => o.mine), others: all.filter((o) => !o.mine), current };
}

// ---- PLA-I79-4: the record's migrations, compared like with like
const lead = (name: string): number | null => {
  const m = /^(\d+)/.exec(name);
  return m ? Number(m[1]) : null;
};
type Rec = { migrations_last?: number | null; migration_names?: string[] };
/** The record against itself: «no cuadran» only when its list ends at another number than the one it says it reached
 * (two values written apart). 38 names 0000–0037 with 37 reached add up. */
export function recordDisagrees(rec: Rec): { last: number; listLast: number; names: number } | null {
  const names = rec.migration_names ?? [];
  if (!names.length || rec.migrations_last == null) return null;
  const nums = names.map(lead).filter((n): n is number => n !== null);
  if (!nums.length) return null;
  const listLast = Math.max(...nums);
  return listLast === rec.migrations_last ? null : { last: rec.migrations_last, listLast, names: names.length };
}
/** The code's migrations the record does not have: by name when it keeps a list, else by number past the one reached. */
export function missingFromRecord(rec: Rec, code: string[]): string[] {
  const names = rec.migration_names ?? [];
  if (names.length) {
    const have = new Set(names);
    const haveNum = new Set(names.map(lead).filter((n) => n !== null));
    return code.filter((c) => {
      const n = lead(c);
      return !have.has(c) && !(n !== null && haveNum.has(n));
    });
  }
  if (rec.migrations_last == null) return [];
  return code.filter((c) => (lead(c) ?? -1) > rec.migrations_last!);
}

// ---- PLA-I79-3: «Aceptar con razón»
export const ACCEPT_DAYS = 90;
/** The warnings about a deliberate choice the owner may accept: migrating in the build (no lock on the host), and by
 * hand. Their id is the finding's. */
export const acceptableId = (kind: "build-lock" | "by-hand", env: string) => `${kind}:${env}`;
/** What must stay true for an acceptance to hold. Build: which branches deploy onto this database in their build (a
 * second one would make two builds migrate at once). By hand: the code still has no migrate step in its build. */
export function acceptFp(kind: "build-lock" | "by-hand", e: CaminoEnv, envs: CaminoEnv[], seen: MigrateWhen | null): string {
  if (kind === "build-lock") {
    const same = (x: CaminoEnv) => !!x.database?.provider && x.database.provider === e.database?.provider && (x.database.name ?? "") === (e.database?.name ?? "");
    const branches = envs.filter((x) => same(x) && x.database?.migrate_when === "build").map((x) => (x.runs.kind === "branch" ? x.runs.branch : x.runs.kind));
    return `build|${[...new Set(branches)].sort().join(",")}`;
  }
  return `mano|${seen ?? "-"}`;
}
/** An acceptance in force: not past its 90 days, and what it accepted is still what is true. */
export function acceptedNow(acc: Record<string, AcceptedWarning> | undefined, id: string, fp: string, now: Date): AcceptedWarning | null {
  const a = acc?.[id];
  if (!a) return null;
  if (new Date(a.until).getTime() <= now.getTime()) return null;
  return a.fp === fp ? a : null;
}

/** Friday from 18:00 on this machine's clock. */
export const inFreeze = (now: Date): boolean => now.getDay() === 5 && now.getHours() >= 18;

export const ENTORNOS_WORDS = defineWords({
  es: {
    kinds: { temporal: "temporal", permanente: "permanente", produccion: "producción", versiones: "versiones" } as Record<EnvKind, string>,
    kindName: { temporal: "Temporal", permanente: "Permanente", produccion: "Producción", versiones: "Versiones" } as Record<EnvKind, string>,
    notLive: "Aún no publicada",
    notLiveLead: "Nada se publica todavía. Elige dónde vivirá; la base, las revisiones y la copia aparecen cuando haya un servidor.",
    notLivePick: "Elige dónde vivirá",
    notLivePickNote: "Al elegir uno, el entorno pasa a publicado y aparece su ficha.",
    leadKind: { temporal: "Uno por propuesta, que se borra al cerrarla", permanente: "Donde se prueba", produccion: "Lo que usa la gente", versiones: "Versiones que la gente descarga e instala" } as Record<EnvKind, string>,
    name: "Nombre",
    kind: "Qué es",
    runs: "Qué corre aquí",
    runsOpts: { branch: "Una rama", pr: "Cada propuesta", promote: "El build probado de otro entorno", tags: "Etiquetas", none: "Todavía nada" } as Record<string, string>,
    branch: "Rama",
    from: "De qué entorno",
    pattern: "Patrón de etiqueta",
    promoteNote: "Lo ideal es publicar el mismo build que se probó. Algunos servicios lo vuelven a construir al promover; lo dice su tarjeta.",
    url: "Dirección",
    urlHint: "de los dominios del servicio cuando está conectado",
    server: "Servidor",
    db: "Base de datos",
    none: "Ninguno",
    noneDb: "Sin base",
    paid: "de pago",
    pickFirst: "Elige un servicio",
    project: "Proyecto en el servicio",
    connectToPick: (s: string) => `Conecta ${s} para elegir de tus proyectos.`,
    connect: "Conectar",
    loading: "Leyendo…",
    nothingThere: "La llave no abre ningún proyecto.",
    rollback: "Volver atrás",
    manualTitle: "Cómo se hace a mano",
    manualLead: "Escribe cómo se despliega y cómo se vuelve atrás. Plania lo guarda en este entorno y lo muestra; nunca corre estos comandos.",
    manualDeploy: "Comando que despliega",
    manualRollback: "Comando que vuelve atrás",
    manualCheck: "Qué comprobar después (una cosa por línea)",
    window: "Ventana para restaurar",
    dbName: "Base",
    dbNameHint: "servidor:puerto / base, en esta Mac",
    dbMine: "Este proyecto",
    dbOthers: "Otras bases",
    dbRemote: (host: string) => `El .env del proyecto apunta a una base en ${host}: no está en esta Mac, así que no aparece aquí.`,
    dbDown: (at: string) => `No pude leer el servidor ${at}.`,
    ownDb: "la del proyecto",
    data: "Datos",
    dataOpts: { sin_confirmar: "Sin confirmar", falsos: "Falsos (semilla)", copia_real: "Copia con datos reales", copia: "Copia sin datos personales", real: "Reales" } as Record<EnvData, string>,
    copiaRealNote: "Copia con datos reales: hay datos de personas en esta Mac. Trátala como producción.",
    src: {
      detectado: "detectado",
      elegido: "elegido",
      supuesto: "supuesto",
      guess: "Plania lo supone; nadie lo confirmó",
      you: "lo guardaste tú",
      settings: "de los ajustes del proyecto",
      envFile: "archivo .env del proyecto",
      publicar: "Publicar",
      code: (b: string) => `el código de ${b}`,
      on: (d: string) => `el ${d}`,
    },
    evidence: {
      counts: (total: number, test: number, other: number, table: string) => `${total} ${total === 1 ? "cuenta" : "cuentas"} en ${table}: ${test} con dominios de prueba, ${other} con otros dominios.`,
      empty: (table: string) => `${table} no tiene cuentas todavía.`,
      notFake: "No parecen datos falsos.",
      looksReal: "Parece una copia con datos reales.",
      looksFake: "Todo parece de prueba.",
      noTable: "No encontré una tabla de cuentas con correo en esta base.",
      unreadable: "No pude leer esta base desde Plania.",
      read: "Contar cuentas",
      reading: "Contando…",
      privacy: "Solo se cuentan; Plania nunca lee un correo.",
    },
    realNote: "Datos reales: ningún agente se conecta aquí. Solo el paso de migrar, con tu aprobación si borra algo.",
    tool: (t: string, dir: string) => `Migraciones: ${t} · ${dir}`,
    history: (n: number, total: number) => `${n} aplicadas de ${total} en el código`,
    historyRead: "Leer cuántas se aplicaron",
    // PLA-I79-5: counts read where they are true.
    codeCount: (n: number, branch: string, tool: string) => `${n} ${n === 1 ? "migración" : "migraciones"} en ${branch} (GitHub) · ${tool}`,
    codeLocal: (n: number, tool: string) => `${n} ${n === 1 ? "migración" : "migraciones"} en la carpeta de esta Mac · ${tool}`,
    folderBehind: (n: number, branch: string) => `La carpeta de esta Mac está ${n} ${n === 1 ? "commit" : "commits"} atrás de ${branch} en GitHub; los números de aquí salen de GitHub.`,
    folderOther: (branch: string) => `La carpeta de esta Mac no coincide con ${branch} en GitHub; los números de aquí salen de GitHub.`,
    appliedRead: (n: number, total: number | null, where: string) => `${n} aplicadas${total !== null ? ` de ${total}` : ""} · leído de ${where}`,
    appliedRecord: (n: number, total: number | null) => `${n} aplicadas${total !== null ? ` de ${total}` : ""} · según el registro`,
    appliedNot: { no_tool: "No sé qué herramienta de migraciones usa.", no_database: "Elige la base para leerlo.", no_key: "Guarda la llave de Neon para leerlo.", unreachable: "No pude leer la base.", not_found: "La llave no abre ese proyecto.", refused: "Neon rechazó la llave guardada." } as Record<string, string>,
    appliedNeon: "En Neon solo se cuenta la tabla de migraciones; ninguna otra.",
    when: "Cuándo se migra",
    whenOpts: {
      // PLA-I79-2: «paso» is read as «build»; its name stays only for the review of an old value.
      paso: { name: "En la construcción", sub: "El servicio construye la versión y su script de construcción corre las migraciones." },
      build: { name: "En la construcción", sub: "El servicio construye la versión y su script de construcción corre las migraciones." },
      llegar: { name: "Plania tras publicar", sub: "Cuando una publicación se fusiona, Plania migra esta base (con una copia antes)." },
      mano: { name: "A mano", sub: "Alguien corre la migración. Fácil de olvidar." },
      nunca: { name: "Al arrancar la app", sub: "Cada reinicio o copia de la app migraría a la vez." },
    } as Record<MigrateWhen, { name: string; sub: string }>,
    whenSeen: (file: string, line: string) => `Lo vi en ${file}: ${line}`,
    whenPlania: "Lo hace Publicar: migra la copia después de fusionar.",
    whenDiffers: (saved: string, seen: string, file: string) => `Aquí dice «${saved}», pero ${file} migra «${seen}».`,
    whenNone: "No encontré en el código de esta rama un comando que migre.",
    rec: {
      pickDb: "Elegir la base de datos",
      provider: (p: string) => `Base de datos: ${p}`,
      sql: "Revisar el SQL antes de migrar",
      approve: "Pedir tu aprobación si una migración borra datos",
      backup: "Copia antes de migrar: la del servicio y una en esta Mac",
      when: (moment: string, file: string | null) => `Cuándo se migra: ${moment}${file ? ` (como hace ${file})` : ""}`,
      whenPick: "Cuándo se migra: elígelo abajo (el código no lo dice)",
    },
    recommended: "recomendado",
    today: "hoy",
    accept: {
      title: "Aceptar con razón",
      lead: "Si es a propósito, di por qué. Dura 90 días, o menos si deja de ser cierto.",
      reasonLabel: "Por qué está bien así",
      save: "Aceptar por 90 días",
      cancel: "Cancelar",
      open: "Aceptar con razón…",
      line: (reason: string, until: string) => `Aceptado: «${reason}» · hasta ${until}`,
      remove: "Quitar",
      build: "Migrar en la construcción sin candado",
      byHand: "Migrar a mano",
      label: "Avisos aceptados",
    },
    sqlReview: "Revisar el SQL antes de migrar",
    sqlReviewSub: "Una revisión gratuita avisa si una migración borra datos o bloquea tablas.",
    approve: "Pedir mi aprobación si una migración borra datos",
    approveSub: "Atada a ese archivo: si cambia, se vuelve a pedir. Un agente nunca puede aprobar.",
    backup: "Copia antes de migrar",
    backupOpts: { proveedor: "Solo la historia del servicio", dump: "La del servicio y una copia en esta Mac antes de publicar migraciones", ninguna: "Ninguna" } as Record<string, string>,
    // PLA-I79-9: where Plania's copy is, how long it stays, how to delete it.
    provHistory: (window: string, free: boolean) => `Historia del servicio: ${window} · ${free ? "gratis" : "de pago"}`,
    dumpWhere: (dir: string) => `Antes de publicar migraciones Plania hace un pg_dump de producción en ${dir}.`,
    dumpPrivacy: "Esto copia datos reales de tus clientes a esta Mac.",
    dumpKeep: "Se guardan las últimas 5 copias y ninguna de más de 30 días; las demás se borran solas.",
    dumpDelete: (dir: string) => `Para borrarlas, borra la carpeta ${dir}.`,
    dumpFail: "Si la copia falla, Publicar te pregunta antes de fusionar.",
    restoreNote: "Restaurar la copia borra lo que la gente guardó después. Si lo roto es el código, se vuelve atrás el código; la base solo si los datos se dañaron.",
    publicar: (who: string) => `Publicar lee esto: ${who}`,
    who: { deploy: "el despliegue migra producción", owner: "tú migras producción a mano", none: "no hay base que migrar" } as Record<string, string>,
    vars: "Variables",
    varsHint: "Nombres que el código lee y los de .env.example, contra el servicio; nunca los valores.",
    varKind: { needed: "necesaria", test: "de prueba", platform: "la pone la plataforma", optional: "opcional" } as Record<string, string>,
    varOnlyExample: "solo en .env.example",
    varPickProject: "Elige el proyecto del servicio arriba para comparar sus variables.",
    varScanned: (read: number, total: number) => `Leí ${read} de ${total} archivos del código.`,
    varsCode: (n: number, branch: string) => `${n} nombres en el código de ${branch}`,
    varsNoKey: "Conecta el servicio para comparar sus variables; mientras, marca las que ya están.",
    varsNone: "No hay .env.example en esta Mac.",
    missing: (n: string) => `falta ${n}`,
    health: "Comprobar que abre",
    healthUrl: "Dirección de salud",
    healthHint: "una ruta de la app que responde en menos de 5 s",
    healthSeen: (p: string) => `Usar ${p} (está en el código)`,
    healthNone: "No encontré una ruta de salud en el código de esta rama.",
    pageSession: "necesita sesión",
    pageSessionProd: "Producción solo abre páginas sin sesión.",
    pageAdd: "Agregar",
    pagePath: "Otra ruta, por ejemplo /precios",
    pageBad: "Una ruta empieza con / y no lleva espacios.",
    check: "Comprobar ahora",
    checking: "Comprobando…",
    checkNote: "Solo lee: abre cada dirección una vez, sin sesión, y no guarda nada.",
    checkNoUrl: "Escribe la dirección para comprobarla.",
    checkWhat: { url: "Dirección", health: "Salud", page: "Página" } as Record<string, string>,
    checkResult: { ok: "abre", protected: "protegida: pide iniciar sesión", redirect: "redirige", error: "error", down: "no responde" } as Record<string, string>,
    checkAt: (t: string) => `Comprobado a las ${t}`,
    checkAlias: (u: string) => `La dirección pública del servicio es ${u}. ¿Usarla?`,
    useAlias: "Usar esta",
    pages: "Páginas que abrir después de publicar",
    pagesHint: "de las páginas que ya conoce El Probador",
    freeze: "No publicar viernes después de las 18:00",
    freezeSub: "Una ventana sin publicaciones.",
    whoPublishes: "Quién",
    onlyYou: "Solo tú publicas aquí. Los agentes piden «desplegar» o «volver atrás» y Plania lo hace con su llave.",
    // PLA-132: how the release step ships, moved here from Ajustes.
    merge: "Fusionar desde Plania",
    mergeSub: "Encendido, publicas con un botón en Bandeja. Apagado, Plania te da el comando para correrlo tú.",
    mergeOn: "Desde Plania",
    mergeOff: "Con el comando",
    // PLA-133: what counts as released and Vercel's deployments, moved here from Ajustes › Avanzado.
    published: "Qué cuenta como publicado",
    publishedSub: "Un paso se cierra como publicado cuando pasa esto.",
    publishedOpts: { auto: "Plania lo decide", env: "El entorno corre el cambio", branch: "La rama publicada lo tiene" } as Record<"auto" | "env" | "branch", string>,
    target: "El entorno que cuenta",
    targetDefault: "prod, por defecto",
    publishedLabel: "Qué cuenta como publicado",
    vercelRead: "Leer los despliegues de Vercel",
    vercelReadSub: "Plania ya lee cada despliegue del proyecto que elegiste arriba con la llave de Conexiones. Llénalo solo para leer otro proyecto u otra llave.",
    vercelProject: "Id del proyecto en Vercel",
    vercelProjectHint: "empieza con prj_; está en Settings del proyecto",
    vercelTeam: "Id del equipo",
    vercelTeamHint: "solo si el proyecto es de un equipo",
    vercelKey: "Variable con la llave",
    vercelKeyHint: "si la dejas vacía: la llave guardada en Conexiones, o VERCEL_TOKEN",
    vercelProd: "Producción de Vercel cuenta como",
    vercelPreview: "Vista previa de Vercel cuenta como",
    vercelLabel: "Despliegues de Vercel",
    vercelOn: "Se leen",
    vercelOff: "No se leen",
    vercelNeedsId: "Falta el id del proyecto.",
    vercelTargetBad: "Va el nombre de un entorno: minúsculas, números, - y _.",
    varBad: "Va el NOMBRE de la variable (mayúsculas, números y _), nunca la llave.",
    add: "Agregar entorno",
    addTitle: "Agregar un entorno",
    addLead: "Un lugar donde corre la app: una previa por propuesta, una copia donde se prueba, producción o versiones para descargar.",
    addName: "Nombre",
    addCreate: "Agregar",
    addCancel: "Cancelar",
    remove: "Quitar este entorno",
    removeNote: "Su registro en Plania se queda con su historia.",
    label: (n: string) => `Entornos: ${n}`,
    record: (r: string) => `lo que Plania sabe de ${r}`,
    recordOf: "lo que Plania sabe de",
    migrations: "Migraciones",
    detected: "detectado",
    edited: "con cambios",
  },
  en: {
    kinds: { temporal: "temporary", permanente: "long-lived", produccion: "production", versiones: "versions" } as Record<EnvKind, string>,
    kindName: { temporal: "Temporary", permanente: "Long-lived", produccion: "Production", versiones: "Versions" } as Record<EnvKind, string>,
    notLive: "Not published yet",
    notLiveLead: "Nothing is published yet. Pick where it will live; the database, the checks and the copy appear once there is a server.",
    notLivePick: "Pick where it will live",
    notLivePickNote: "Once you pick one, the environment counts as published and its card appears.",
    leadKind: { temporal: "One per PR, deleted when it closes", permanente: "Where things are tested", produccion: "What people use", versiones: "Versions people download and install" } as Record<EnvKind, string>,
    name: "Name",
    kind: "What it is",
    runs: "What runs here",
    runsOpts: { branch: "A branch", pr: "Each PR", promote: "Another environment's tested build", tags: "Tags", none: "Nothing yet" } as Record<string, string>,
    branch: "Branch",
    from: "From which environment",
    pattern: "Tag pattern",
    promoteNote: "Ideally the build that was tested is the one released. Some services rebuild on promote; its card says so.",
    url: "Address",
    urlHint: "from the service's domains when it is connected",
    server: "Server",
    db: "Database",
    none: "None",
    noneDb: "No database",
    paid: "paid",
    pickFirst: "Pick a service",
    project: "Project on the service",
    connectToPick: (s: string) => `Connect ${s} to pick from your projects.`,
    connect: "Connect",
    loading: "Reading…",
    nothingThere: "The key opens no project.",
    rollback: "Rollback",
    manualTitle: "How it is done by hand",
    manualLead: "Write how it deploys and how it rolls back. Plania keeps it on this environment and shows it; it never runs these commands.",
    manualDeploy: "Command that deploys",
    manualRollback: "Command that rolls back",
    manualCheck: "What to check afterwards (one per line)",
    window: "Restore window",
    dbName: "Database",
    dbNameHint: "server:port / database, on this Mac",
    dbMine: "This project",
    dbOthers: "Other databases",
    dbRemote: (host: string) => `The project's .env points at a database on ${host}: it is not on this Mac, so it is not listed.`,
    dbDown: (at: string) => `Could not read the server ${at}.`,
    ownDb: "the project's",
    data: "Data",
    dataOpts: { sin_confirmar: "Not confirmed", falsos: "Fake (seed)", copia_real: "Copy with real data", copia: "Copy without personal data", real: "Real" } as Record<EnvData, string>,
    copiaRealNote: "Copy with real data: people's data is on this Mac. Treat it like production.",
    src: {
      detectado: "detected",
      elegido: "chosen",
      supuesto: "assumed",
      guess: "Plania assumes it; nobody confirmed it",
      you: "you saved it",
      settings: "from the project's settings",
      envFile: "the project's .env file",
      publicar: "Release",
      code: (b: string) => `${b}'s code`,
      on: (d: string) => `on ${d}`,
    },
    evidence: {
      counts: (total: number, test: number, other: number, table: string) => `${total} ${total === 1 ? "account" : "accounts"} in ${table}: ${test} on test domains, ${other} on other domains.`,
      empty: (table: string) => `${table} has no accounts yet.`,
      notFake: "This does not look like fake data.",
      looksReal: "It looks like a copy with real data.",
      looksFake: "Everything looks like test data.",
      noTable: "No accounts table with an email column in this database.",
      unreadable: "Plania could not read this database.",
      read: "Count accounts",
      reading: "Counting…",
      privacy: "Counted only; Plania never reads an email.",
    },
    realNote: "Real data: no agent connects here. Only the migrate step, with your approval if it deletes anything.",
    tool: (t: string, dir: string) => `Migrations: ${t} · ${dir}`,
    history: (n: number, total: number) => `${n} applied of ${total} in the code`,
    historyRead: "Read how many were applied",
    codeCount: (n: number, branch: string, tool: string) => `${n} ${n === 1 ? "migration" : "migrations"} on ${branch} (GitHub) · ${tool}`,
    codeLocal: (n: number, tool: string) => `${n} ${n === 1 ? "migration" : "migrations"} in this Mac's folder · ${tool}`,
    folderBehind: (n: number, branch: string) => `This Mac's folder is ${n} ${n === 1 ? "commit" : "commits"} behind ${branch} on GitHub; the numbers here come from GitHub.`,
    folderOther: (branch: string) => `This Mac's folder does not match ${branch} on GitHub; the numbers here come from GitHub.`,
    appliedRead: (n: number, total: number | null, where: string) => `${n} applied${total !== null ? ` of ${total}` : ""} · read from ${where}`,
    appliedRecord: (n: number, total: number | null) => `${n} applied${total !== null ? ` of ${total}` : ""} · per the record`,
    appliedNot: { no_tool: "Unknown migration tool.", no_database: "Pick the database to read it.", no_key: "Save the Neon key to read it.", unreachable: "Could not read the database.", not_found: "The key does not open that project.", refused: "Neon refused the saved key." } as Record<string, string>,
    appliedNeon: "On Neon only the migrations table is counted; nothing else.",
    when: "When it migrates",
    whenOpts: {
      paso: { name: "In the build", sub: "The service builds the version and its build script runs the migrations." },
      build: { name: "In the build", sub: "The service builds the version and its build script runs the migrations." },
      llegar: { name: "Plania after releasing", sub: "When a release merges, Plania migrates this database (backing it up first)." },
      mano: { name: "By hand", sub: "Someone runs the migration. Easy to forget." },
      nunca: { name: "When the app starts", sub: "Every restart or copy of the app would migrate at once." },
    } as Record<MigrateWhen, { name: string; sub: string }>,
    whenSeen: (file: string, line: string) => `Seen in ${file}: ${line}`,
    whenPlania: "Release does it: it migrates the copy after merging.",
    whenDiffers: (saved: string, seen: string, file: string) => `This says «${saved}», but ${file} migrates «${seen}».`,
    whenNone: "No migrate command in this branch's code.",
    rec: {
      pickDb: "Pick the database",
      provider: (p: string) => `Database: ${p}`,
      sql: "Review the SQL before migrating",
      approve: "Ask for your approval when a migration deletes data",
      backup: "Backup before migrating: the service's and one on this Mac",
      when: (moment: string, file: string | null) => `When it migrates: ${moment}${file ? ` (as ${file} does)` : ""}`,
      whenPick: "When it migrates: pick it below (the code does not say)",
    },
    recommended: "recommended",
    today: "today",
    accept: {
      title: "Accept with a reason",
      lead: "If it is on purpose, say why. It lasts 90 days, or less if it stops being true.",
      reasonLabel: "Why this is fine",
      save: "Accept for 90 days",
      cancel: "Cancel",
      open: "Accept with a reason…",
      line: (reason: string, until: string) => `Accepted: «${reason}» · until ${until}`,
      remove: "Remove",
      build: "Migrating in the build with no lock",
      byHand: "Migrating by hand",
      label: "Accepted warnings",
    },
    sqlReview: "Review the SQL before migrating",
    sqlReviewSub: "squawk warns when a migration deletes data or locks tables. It is free.",
    approve: "Ask for my approval when a migration deletes data",
    approveSub: "Tied to that file: if it changes, it asks again. An agent can never approve.",
    backup: "Backup before migrating",
    backupOpts: { proveedor: "Only the service's history", dump: "The service's and a copy on this Mac before releasing migrations", ninguna: "None" } as Record<string, string>,
    provHistory: (window: string, free: boolean) => `Service history: ${window} · ${free ? "free" : "paid"}`,
    dumpWhere: (dir: string) => `Before releasing migrations Plania takes a pg_dump of production into ${dir}.`,
    dumpPrivacy: "This copies your customers' real data onto this Mac.",
    dumpKeep: "The last 5 copies are kept and none older than 30 days; the rest are deleted on their own.",
    dumpDelete: (dir: string) => `To delete them, delete the folder ${dir}.`,
    dumpFail: "If the copy fails, Release asks you before merging.",
    restoreNote: "Restoring a backup erases what people saved afterwards. If the code is what broke, roll the code back; the database only if the data was damaged.",
    publicar: (who: string) => `Release reads this: ${who}`,
    who: { deploy: "the deploy migrates production", owner: "you migrate production by hand", none: "there is no database to migrate" } as Record<string, string>,
    vars: "Variables",
    varsHint: "Names the code reads and .env.example's, against the service; never the values.",
    varKind: { needed: "needed", test: "test only", platform: "set by the platform", optional: "optional" } as Record<string, string>,
    varOnlyExample: "only in .env.example",
    varPickProject: "Pick the service's project above to compare its variables.",
    varScanned: (read: number, total: number) => `Read ${read} of ${total} code files.`,
    varsCode: (n: number, branch: string) => `${n} names in ${branch}'s code`,
    varsNoKey: "Connect the service to compare its variables; meanwhile, mark the ones already there.",
    varsNone: "There is no .env.example on this Mac.",
    missing: (n: string) => `missing ${n}`,
    health: "Check that it opens",
    healthUrl: "Health address",
    healthHint: "an app route that answers in under 5 s",
    healthSeen: (p: string) => `Use ${p} (it is in the code)`,
    healthNone: "No health route in this branch's code.",
    pageSession: "needs a session",
    pageSessionProd: "Production only opens pages with no session.",
    pageAdd: "Add",
    pagePath: "Another path, e.g. /pricing",
    pageBad: "A path starts with / and has no spaces.",
    check: "Check now",
    checking: "Checking…",
    checkNote: "Read only: opens each address once, signed out, and stores nothing.",
    checkNoUrl: "Write the address to check it.",
    checkWhat: { url: "Address", health: "Health", page: "Page" } as Record<string, string>,
    checkResult: { ok: "opens", protected: "protected: asks to sign in", redirect: "redirects", error: "error", down: "does not answer" } as Record<string, string>,
    checkAt: (t: string) => `Checked at ${t}`,
    checkAlias: (u: string) => `The service's public address is ${u}. Use it?`,
    useAlias: "Use it",
    pages: "Pages to open after releasing",
    pagesHint: "from the pages El Probador already knows",
    freeze: "No releases on Friday after 18:00",
    freezeSub: "A window with no releases.",
    whoPublishes: "Who",
    onlyYou: "Only you release here. Agents ask to «deploy» or «roll back» and Plania does it with its key.",
    merge: "Merge from Plania",
    mergeSub: "On, you release with a button in Inbox. Off, Plania gives you the command to run yourself.",
    mergeOn: "From Plania",
    mergeOff: "With the command",
    published: "What counts as released",
    publishedSub: "A step closes as released when this happens.",
    publishedOpts: { auto: "Plania decides", env: "The environment runs the change", branch: "The published branch has it" } as Record<"auto" | "env" | "branch", string>,
    target: "The environment that counts",
    targetDefault: "prod, by default",
    publishedLabel: "What counts as released",
    vercelRead: "Read Vercel's deployments",
    vercelReadSub: "Plania already reads every deployment of the project picked above, with the key in Connections. Fill this in only to read another project or another key.",
    vercelProject: "Vercel project id",
    vercelProjectHint: "starts with prj_; it is in the project's Settings",
    vercelTeam: "Team id",
    vercelTeamHint: "only if the project belongs to a team",
    vercelKey: "Variable with the key",
    vercelKeyHint: "left empty: the key saved in Connections, or VERCEL_TOKEN",
    vercelProd: "Vercel production counts as",
    vercelPreview: "Vercel preview counts as",
    vercelLabel: "Vercel deployments",
    vercelOn: "Read",
    vercelOff: "Not read",
    vercelNeedsId: "The project id is missing.",
    vercelTargetBad: "An environment's name goes here: lowercase, digits, - and _.",
    varBad: "The variable's NAME goes here (capitals, digits and _), never the key.",
    add: "Add an environment",
    addTitle: "Add an environment",
    addLead: "A place where the app runs: a preview per PR, a copy where things are tested, production or versions to download.",
    addName: "Name",
    addCreate: "Add",
    addCancel: "Cancel",
    remove: "Remove this environment",
    removeNote: "Its record in Plania stays with its history.",
    label: (n: string) => `Environments: ${n}`,
    record: (r: string) => `record ${r}`,
    recordOf: "what Plania knows of",
    migrations: "Migrations",
    detected: "detected",
    edited: "changed",
  },
});
export const entornosWords = (language: Language = getLanguage()) => words(ENTORNOS_WORDS, language);

/** What a service's rollback restores and how long a backup can be restored, from the research. */
export const ROLLBACK_WORDS = defineWords({
  es: {
    vercel: { rollback: "Al instante, solo dominios: las variables no vuelven.", window: "Despliegues anteriores, mientras existan" },
    netlify: { rollback: "Restaurar un despliegue publicado antes.", window: "Despliegues anteriores, mientras existan" },
    render: { rollback: "Con build y variables de ese momento.", window: "Los últimos despliegues" },
    railway: { rollback: "Si el servicio lo permite en su plan.", window: "Los últimos despliegues" },
    fly: { rollback: "Redesplegar la imagen anterior (no hay comando de volver).", window: "Mientras exista la imagen" },
    cloudflare: { rollback: "Entre las últimas 100 versiones.", window: "100 versiones" },
    github_releases: { rollback: "Marcar la versión anterior como la última.", window: "Todas las versiones publicadas" },
    mac_service: { rollback: "Con tu comando, si guardas la versión anterior.", window: "La que guardes" },
    own_server: { rollback: "Con tu comando.", window: "La que guardes" },
    neon: { rollback: "Restaurar a un punto en el tiempo o a una rama.", window: "Plan gratis: 6 horas" },
    supabase: { rollback: "Copias automáticas en planes de pago; en el gratis, el volcado que hace Plania.", window: "Plan gratis: ninguna automática" },
    planetscale: { rollback: "Copias cada 12 horas.", window: "Según el plan (sin plan gratis)" },
    postgres: { rollback: "pg_restore de la copia que hace Plania.", window: "La que guardes" },
    mysql: { rollback: "La copia de mysqldump.", window: "La que guardes" },
    local_postgres: { rollback: "La copia que Plania hace antes de migrar.", window: "La que guardes" },
  } as Record<string, { rollback: string; window: string }>,
  en: {
    vercel: { rollback: "Instant, domains only: variables do not roll back.", window: "Earlier deployments, while they exist" },
    netlify: { rollback: "Restore a deployment published before.", window: "Earlier deployments, while they exist" },
    render: { rollback: "With the build and variables of that moment.", window: "The last deployments" },
    railway: { rollback: "If the service allows it on its plan.", window: "The last deployments" },
    fly: { rollback: "Redeploy the previous image (no rollback command).", window: "While the image exists" },
    cloudflare: { rollback: "Among the last 100 versions.", window: "100 versions" },
    github_releases: { rollback: "Mark the previous version as latest.", window: "Every published version" },
    mac_service: { rollback: "With your command, if you keep the previous version.", window: "Whatever you keep" },
    own_server: { rollback: "With your command.", window: "Whatever you keep" },
    neon: { rollback: "Restore to a point in time or to a branch.", window: "Free plan: 6 hours" },
    supabase: { rollback: "Automatic backups on paid plans; on free, the dump Plania takes.", window: "Free plan: no automatic one" },
    planetscale: { rollback: "Backups every 12 hours.", window: "Depends on the plan (no free plan)" },
    postgres: { rollback: "pg_restore of the backup Plania takes.", window: "Whatever you keep" },
    mysql: { rollback: "The mysqldump backup.", window: "Whatever you keep" },
    local_postgres: { rollback: "The backup Plania takes before migrating.", window: "Whatever you keep" },
  } as Record<string, { rollback: string; window: string }>,
});
export const rollbackOf = (id: ProviderId, language: Language = getLanguage()) => words(ROLLBACK_WORDS, language)[id] ?? null;

// ---- PLA-I70-14: the review says each changed field in plain words, one line per change.
export const ENV_CHANGE_WORDS = defineWords({
  es: {
    added: (n: string) => `Nuevo entorno «${n}»`,
    removed: (n: string) => `Se quita el entorno «${n}»`,
    field: (env: string, what: string, from: string, to: string) => `${env}: ${what} pasa de ${from} a ${to}`,
    what: { name: "el nombre", kind: "el tipo", runs: "lo que corre", url: "la dirección", server: "el servidor", project: "el proyecto del servicio", db: "la base de datos", dbName: "el nombre de la base", data: "los datos", when: "cuándo se migra", lock: "el candado de migración", sql: "la revisión del SQL", approve: "pedir tu aprobación si se borran datos", backup: "la copia antes de migrar", roles: "los tres usuarios", health: "la dirección de salud", pages: "las páginas a abrir", deploy: "el comando que despliega", rollback: "el comando que vuelve atrás", check: "lo que se comprueba", freeze: "no publicar viernes tarde", vars: "las variables marcadas" },
    yes: "sí",
    no: "no",
    nothing: "nada",
    runs: (r: CaminoEnv["runs"]) => (r.kind === "branch" ? `la rama ${r.branch}` : r.kind === "pr" ? "cada propuesta" : r.kind === "promote" ? `el build de ${r.from || "otro entorno"}` : r.kind === "tags" ? `las etiquetas ${r.pattern}` : "nada todavía"),
  },
  en: {
    added: (n: string) => `New environment «${n}»`,
    removed: (n: string) => `Environment «${n}» is removed`,
    field: (env: string, what: string, from: string, to: string) => `${env}: ${what} goes from ${from} to ${to}`,
    what: { name: "the name", kind: "the type", runs: "what runs", url: "the address", server: "the server", project: "the service project", db: "the database", dbName: "the database name", data: "the data", when: "when it migrates", lock: "the migration lock", sql: "the SQL review", approve: "asking for your approval when data is deleted", backup: "the backup before migrating", roles: "the three users", health: "the health address", pages: "the pages to open", deploy: "the deploy command", rollback: "the rollback command", check: "what is checked", freeze: "no Friday-evening releases", vars: "the ticked variables" },
    yes: "yes",
    no: "no",
    nothing: "nothing",
    runs: (r: CaminoEnv["runs"]) => (r.kind === "branch" ? `branch ${r.branch}` : r.kind === "pr" ? "each PR" : r.kind === "promote" ? `the build of ${r.from || "another environment"}` : r.kind === "tags" ? `tags ${r.pattern}` : "nothing yet"),
  },
});

/** One plain line per changed field between the environments as read and as staged. */
/** nameOf turns a service id into its name (the screen passes serviceName; ids are never shown). */
export function envChanges(before: CaminoEnv[], after: CaminoEnv[], language: Language = getLanguage(), nameOf: (id: string) => string = (id) => id): string[] {
  const w = words(ENV_CHANGE_WORDS, language);
  const e = words(ENTORNOS_WORDS, language);
  const out: string[] = [];
  for (const b of before) if (!after.some((a) => a.id === b.id)) out.push(w.removed(b.name));
  for (const a of after) {
    const b = before.find((x) => x.id === a.id);
    if (!b) {
      out.push(w.added(a.name));
      continue;
    }
    const yn = (v: boolean) => (v ? w.yes : w.no);
    const nz = (v: string | null | undefined) => v || w.nothing;
    const line = (what: string, from: string, to: string) => from !== to && out.push(w.field(a.name, what, from, to));
    line(w.what.name, b.name, a.name);
    line(w.what.kind, e.kinds[b.kind], e.kinds[a.kind]);
    line(w.what.runs, w.runs(b.runs), w.runs(a.runs));
    line(w.what.url, nz(b.url), nz(a.url));
    line(w.what.server, b.server.provider ? nameOf(b.server.provider) : w.nothing, a.server.provider ? nameOf(a.server.provider) : w.nothing);
    line(w.what.project, nz(b.server.project), nz(a.server.project));
    line(w.what.deploy, nz(b.server.manual?.deploy), nz(a.server.manual?.deploy));
    line(w.what.rollback, nz(b.server.manual?.rollback), nz(a.server.manual?.rollback));
    line(w.what.check, b.server.manual?.check.join(", ") || w.nothing, a.server.manual?.check.join(", ") || w.nothing);
    const d0 = b.database;
    const d1 = a.database;
    line(w.what.db, d0?.provider ? nameOf(d0.provider) : w.nothing, d1?.provider ? nameOf(d1.provider) : w.nothing);
    if (d1) {
      // PLA-I79-6: the port is part of which database it is.
      const at = (d: typeof d1 | null | undefined) => (d?.name ? `${d.port ? `:${d.port} / ` : ""}${d.name}` : null);
      line(w.what.dbName, nz(at(d0)), nz(at(d1)));
      line(w.what.data, d0 ? e.dataOpts[d0.data]! : w.nothing, e.dataOpts[d1.data]!);
      line(w.what.when, d0 ? e.whenOpts[d0.migrate_when].name : w.nothing, e.whenOpts[d1.migrate_when].name);
      line(w.what.sql, yn(!!d0?.sql_review), yn(d1.sql_review));
      line(w.what.approve, yn(!!d0?.approve_destructive), yn(d1.approve_destructive));
      line(w.what.backup, d0 ? e.backupOpts[d0.backup]! : w.nothing, e.backupOpts[d1.backup]!);
    }
    line(w.what.health, nz(b.health.url), nz(a.health.url));
    line(w.what.pages, b.health.pages.join(", ") || w.nothing, a.health.pages.join(", ") || w.nothing);
    line(w.what.freeze, yn(b.freeze), yn(a.freeze));
    line(w.what.vars, b.vars.join(", ") || w.nothing, a.vars.join(", ") || w.nothing);
  }
  return out;
}
