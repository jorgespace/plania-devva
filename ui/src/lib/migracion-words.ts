// PLA-195: a migration held at Publicar, said for someone who does not read SQL. Each statement the server sends
// (Camino's sqlChanges: `statements` lose data, `also` only reshape) becomes one sentence about the app's data, naming
// the table and the column; the SQL itself stays behind «Ver el detalle técnico». Pure, tested in test/pla-195-*.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export const MIGRACION_WORDS = defineWords({
  es: {
    dropTable: (t: string) => `Borra la tabla ${t} con todo lo que guarda.`,
    dropSchema: (t: string) => `Borra ${t} entera, con todas sus tablas.`,
    dropColumn: (c: string, t: string) => `Borra el dato ${c} de ${t}: se pierde lo guardado ahí.`,
    truncate: (t: string) => `Vacía la tabla ${t}: borra todas sus filas.`,
    deleteAll: (t: string) => `Borra todas las filas de ${t}.`,
    changeType: (c: string, t: string) => `Cambia la forma en que se guarda ${c} en ${t}: los datos se convierten y alguno podría no caber.`,
    renameColumn: (a: string, b: string, t: string) => `Cambia el nombre de ${a} a ${b} en ${t}: lo que use el nombre viejo deja de encontrarlo.`,
    renameTable: (a: string, b: string) => `Cambia el nombre de la tabla ${a} a ${b}: lo que use el nombre viejo deja de encontrarla.`,
    rename: (t: string) => `Cambia un nombre en ${t}: lo que use el nombre viejo deja de encontrarlo.`,
    dropRule: (r: string, t: string) => `Quita la regla ${r} de ${t}: no borra datos, deja de revisar lo que se guarda.`,
    dropIndex: (i: string) => `Quita el índice ${i}: no borra datos; algunas búsquedas pueden ir más lentas.`,
    dropView: (v: string) => `Quita la vista ${v}: no guarda datos propios.`,
    dropType: (v: string) => `Quita el tipo ${v}: no borra datos.`,
    other: "Cambia la forma de los datos.",
    name: (n: string) => `«${n}»`,
    // The hold
    title: "Este cambio puede borrar datos",
    lead: (title: string) => `Antes de publicar, confirma que entiendes qué pasa con los datos de quien usa ${title}:`,
    also: "También, sin borrar nada:",
    backup: {
      proveedor: "Tu proveedor de base de datos guarda copias de producción: si algo sale mal, se puede volver atrás desde ahí.",
      dump: "Plania respalda la base de producción antes de migrar.",
      ninguna: "Producción no tiene respaldo configurado: lo que se borre no se puede recuperar.",
    } as Record<string, string>,
    noBackup: "No sabemos si producción tiene respaldo: lo que se borre podría no recuperarse.",
    technical: "Ver el detalle técnico",
    accept: "Entiendo, se pueden perder esos datos",
    accepted: "Aceptado",
    acceptFailed: "No se pudo guardar tu respuesta. Inténtalo otra vez.",
    thenPublish: "Cuando lo aceptes, Publicar cambios queda listo.",
    review: "Una migración de esta publicación tiene errores y hay que corregirla antes de publicar. Pídeselo al equipo.",
  },
  en: {
    dropTable: (t: string) => `Deletes the table ${t} with everything in it.`,
    dropSchema: (t: string) => `Deletes ${t} entirely, with all its tables.`,
    dropColumn: (c: string, t: string) => `Deletes the field ${c} from ${t}: what is stored there is lost.`,
    truncate: (t: string) => `Empties the table ${t}: deletes all its rows.`,
    deleteAll: (t: string) => `Deletes every row of ${t}.`,
    changeType: (c: string, t: string) => `Changes how ${c} is stored in ${t}: the data is converted and some may not fit.`,
    renameColumn: (a: string, b: string, t: string) => `Renames ${a} to ${b} in ${t}: whatever uses the old name stops finding it.`,
    renameTable: (a: string, b: string) => `Renames the table ${a} to ${b}: whatever uses the old name stops finding it.`,
    rename: (t: string) => `Renames something in ${t}: whatever uses the old name stops finding it.`,
    dropRule: (r: string, t: string) => `Removes the rule ${r} from ${t}: no data is deleted, it stops checking what is saved.`,
    dropIndex: (i: string) => `Removes the index ${i}: no data is deleted; some searches may get slower.`,
    dropView: (v: string) => `Removes the view ${v}: it holds no data of its own.`,
    dropType: (v: string) => `Removes the type ${v}: no data is deleted.`,
    other: "Changes the shape of the data.",
    name: (n: string) => `«${n}»`,
    title: "This change can delete data",
    lead: (title: string) => `Before releasing, confirm you understand what happens to the data of ${title}'s users:`,
    also: "Also, without deleting anything:",
    backup: {
      proveedor: "Your database provider keeps production backups: if something goes wrong, it can be rolled back from there.",
      dump: "Plania backs up the production database before migrating.",
      ninguna: "Production has no backup set up: what is deleted cannot be recovered.",
    } as Record<string, string>,
    noBackup: "We do not know whether production has a backup: what is deleted might not be recoverable.",
    technical: "See the technical detail",
    accept: "I understand, that data may be lost",
    accepted: "Accepted",
    acceptFailed: "Your answer could not be saved. Try again.",
    thenPublish: "Once you accept it, Publish changes is ready.",
    review: "A migration in this release has errors and must be fixed before releasing. Ask the team.",
  },
});

export const migracionWords = (language: Language = getLanguage()) => words(MIGRACION_WORDS, language);

const NAME = String.raw`((?:"[^"]+"|[\w$]+)(?:\.(?:"[^"]+"|[\w$]+))?)`;
const re = (s: string) => new RegExp(s.replace(/NAME/g, NAME), "i");
const bareName = (raw: string) => raw.replace(/"/g, "").split(".").pop()!;
const TABLE = String.raw`^alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?NAME`;

/** One statement as one sentence about the app's data. */
export function explainSql(sql: string, language: Language = getLanguage()): string {
  const w = migracionWords(language);
  const s = sql.replace(/\s+/g, " ").trim();
  const nameOf = (raw: string) => w.name(bareName(raw));
  let m: RegExpExecArray | null;
  if ((m = re(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?NAME`).exec(s))) return w.dropTable(nameOf(m[1]!));
  if ((m = re(String.raw`^drop\s+(?:schema|database)\s+(?:if\s+exists\s+)?NAME`).exec(s))) return w.dropSchema(nameOf(m[1]!));
  if ((m = re(String.raw`^truncate\s+(?:table\s+)?(?:only\s+)?NAME`).exec(s))) return w.truncate(nameOf(m[1]!));
  if ((m = re(String.raw`^delete\s+from\s+(?:only\s+)?NAME`).exec(s))) return w.deleteAll(nameOf(m[1]!));
  if ((m = re(String.raw`^drop\s+index\s+(?:concurrently\s+)?(?:if\s+exists\s+)?NAME`).exec(s))) return w.dropIndex(nameOf(m[1]!));
  if ((m = re(String.raw`^drop\s+(?:materialized\s+)?view\s+(?:if\s+exists\s+)?NAME`).exec(s))) return w.dropView(nameOf(m[1]!));
  if ((m = re(String.raw`^drop\s+type\s+(?:if\s+exists\s+)?NAME`).exec(s))) return w.dropType(nameOf(m[1]!));
  const t = re(TABLE).exec(s);
  if (t) {
    const table = nameOf(t[1]!);
    const rest = s.slice(t[0].length);
    if ((m = re(String.raw`\brename\s+(?:column\s+)?NAME\s+to\s+NAME`).exec(rest))) return w.renameColumn(nameOf(m[1]!), nameOf(m[2]!), table);
    if ((m = re(String.raw`\brename\s+to\s+NAME`).exec(rest))) return w.renameTable(table, nameOf(m[1]!));
    if (/\brename\b/i.test(rest)) return w.rename(table);
    if ((m = re(String.raw`\balter\s+(?:column\s+)?NAME\s+(?:set\s+data\s+)?type\b`).exec(rest))) return w.changeType(nameOf(m[1]!), table);
    if ((m = re(String.raw`\bdrop\s+constraint\s+(?:if\s+exists\s+)?NAME`).exec(rest))) {
      const col = re(String.raw`\bdrop\s+(?:column\s+)?(?!constraint\b)(?:if\s+exists\s+)?NAME`).exec(rest);
      return col ? w.dropColumn(nameOf(col[1]!), table) : w.dropRule(nameOf(m[1]!), table);
    }
    if ((m = re(String.raw`\bdrop\s+(?:column\s+)?(?:if\s+exists\s+)?NAME`).exec(rest))) return w.dropColumn(nameOf(m[1]!), table);
  }
  return w.other;
}
