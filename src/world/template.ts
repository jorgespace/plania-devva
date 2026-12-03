// PLA-I3-8 (El mundo): the data template, the SQL that fills a change's data copy with invented people
// (src/world/people.ts). The format, also in docs/world.md:
//
//   - Plain SQL, run on the data copy once its schema is migrated to the change, in one transaction.
//   - A block between a line `-- plania:each person` and a line `-- plania:end` is written once per person.
//   - Inside a block, {{person.FIELD}} is the person's value with single quotes doubled, so it goes between quotes:
//     '{{person.name}}'. FIELD is one of n, id, first, last, name, email, phone, birthdate, city.
//   - Anywhere, {{people.count}} is how many people there are and {{seed}} the seed (quotes doubled too).
//   - Any other {{...}} is refused, so a typo never reaches the database.
//
// With no template set, DEFAULT_TEMPLATE makes a table of its own, plania_people, and fills it: every data copy holds
// the invented people, whatever the app's schema.
import { inventPeople, type Person } from "./people.js";

export const DEFAULT_TEMPLATE = [
  "create table if not exists plania_people (n integer primary key, id text not null, first_name text not null, last_name text not null, email text not null, phone text not null, birthdate date not null, city text not null);",
  "-- plania:each person",
  "insert into plania_people (n, id, first_name, last_name, email, phone, birthdate, city) values ({{person.n}}, '{{person.id}}', '{{person.first}}', '{{person.last}}', '{{person.email}}', '{{person.phone}}', '{{person.birthdate}}', '{{person.city}}');",
  "-- plania:end",
].join("\n");

const FIELDS: readonly (keyof Person)[] = ["n", "id", "first", "last", "name", "email", "phone", "birthdate", "city"];
const sqlText = (v: unknown) => String(v).replace(/'/g, "''");

export type Filled = { ok: true; sql: string; people: Person[] } | { ok: false; error: string };

/** The template written out for these people. */
export function fillTemplate(template: string, seed: string, count: number): Filled {
  const people = inventPeople(seed, count);
  const lines = template.split(/\r?\n/);
  const out: string[] = [];
  const global = (text: string): string | null => {
    let bad: string | null = null;
    const r = text.replace(/\{\{\s*([a-z.]+)\s*\}\}/g, (all, name: string) => {
      if (name === "people.count") return String(people.length);
      if (name === "seed") return sqlText(seed);
      bad ??= all;
      return all;
    });
    return bad ? null : r;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*--\s*plania:each\s+person\s*$/.test(line)) {
      const block: string[] = [];
      let j = i + 1;
      for (; j < lines.length && !/^\s*--\s*plania:end\s*$/.test(lines[j]!); j++) block.push(lines[j]!);
      if (j >= lines.length) return { ok: false, error: `line ${i + 1}: a "-- plania:each person" block has no "-- plania:end"` };
      for (const p of people) {
        for (const b of block) {
          let bad: string | null = null;
          const filled = b.replace(/\{\{\s*([a-z.]+)\s*\}\}/g, (all, name: string) => {
            if (name.startsWith("person.") && (FIELDS as readonly string[]).includes(name.slice(7))) return sqlText(p[name.slice(7) as keyof Person]);
            if (name === "people.count") return String(people.length);
            if (name === "seed") return sqlText(seed);
            bad ??= all;
            return all;
          });
          if (bad) return { ok: false, error: `unknown placeholder ${bad}` };
          out.push(filled);
        }
      }
      i = j;
      continue;
    }
    if (/^\s*--\s*plania:end\s*$/.test(line)) return { ok: false, error: `line ${i + 1}: "-- plania:end" without a block` };
    const g = global(line);
    if (g === null) return { ok: false, error: `line ${i + 1}: unknown placeholder (only {{people.count}} and {{seed}} outside a person block)` };
    out.push(g);
  }
  return { ok: true, sql: out.join("\n"), people };
}
