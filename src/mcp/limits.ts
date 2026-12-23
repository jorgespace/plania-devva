import { ToolError } from "./errors.js";

// Size limits for text written over MCP, checked in code so they come back as TOO_LARGE {field, max}
// instead of an SDK validation error. Strings count characters; arrays count items.
export const TEXT_LIMITS: Record<string, number> = {
  key: 40,
  task_key: 40,
  parent_key: 40,
  initiative_key: 40,
  name: 40,
  title: 200,
  summary: 300,
  headline: 280,
  reason: 2_000,
  purpose: 300,
  command: 1_000,
  teardown: 1_000,
  locator: 300,
  cost_note: 2_000,
  introduced_by: 200,
  found_in: 40,
  share_reason: 500,
  branch: 200,
  base_branch: 200,
  pr_url: 500,
  url: 500,
  adr_url: 500,
  request_id: 200,
  next_action: 2_000,
  in_progress_note: 2_000,
  text: 2_000,
  cite: 2_000,
  note: 4_000,
  state_note: 4_000,
  question: 4_000,
  answer: 4_000,
  scope: 50_000,
  body: 50_000,
  rules: 20_000,
  adr_body: 100_000,
  markdown: 200_000,
  // PLA-216 (guided test 4): finish's muestra.datos (the SQL that seeds fake rows for El Probador) is nested, and nested
  // strings without an entry here were capped at 500, so a three-row sample (~700 characters) was refused although the
  // tool schema allows 20000. frase keeps the schema's 160.
  datos: 20_000,
  frase: 160,
};

const DEFAULT_TEXT = 10_000;

export const ITEM_LIMITS: Record<string, { items: number; each: number }> = {
  blocked_by: { items: 50, each: 200 },
  checks: { items: 50, each: 500 },
  tags: { items: 20, each: 40 },
  options: { items: 10, each: 300 },
  commits: { items: 200, each: 64 },
  // batch ops: each op is checked again on its own, with the limits of its fields.
  ops: { items: 50, each: 200_000 },
  fields: { items: 50, each: 60 },
  attachments: { items: 10, each: 500 },
  areas: { items: 30, each: 200 },
  migrations: { items: 500, each: 120 },
};

function checkText(field: string, value: string, max: number): void {
  // PLA-I97-2: the error names the field, the limit, what was sent and the fix.
  if (value.length > max) throw new ToolError("TOO_LARGE", { field, max, sent: value.length, fix: `shorten ${field} to ${max} characters or fewer and send again` });
}

// PLA-I97-2: fields whose tool schema sets every nested limit itself. The walk below capped any nested string without an
// entry at 500, under the schema's own limit: deliver_stage's data.approach (schema 2000) was refused 20 times in a month.
export const SCHEMA_SIZED: Record<string, readonly string[]> = { deliver_stage: ["data"], finish: ["muestra"] };

// Walks the top-level fields of a tool input (and one level into arrays and plain objects).
export function checkSizes(input: Record<string, unknown>, schemaSized: readonly string[] = []): void {
  for (const [field, value] of Object.entries(input)) {
    if (schemaSized.includes(field)) continue;
    if (typeof value === "string") checkText(field, value, TEXT_LIMITS[field] ?? DEFAULT_TEXT);
    else if (Array.isArray(value)) {
      const limit = ITEM_LIMITS[field] ?? { items: 100, each: DEFAULT_TEXT };
      if (value.length > limit.items) throw new ToolError("TOO_LARGE", { field, max: limit.items, sent: value.length, fix: `send ${limit.items} items or fewer` });
      for (const item of value) {
        if (typeof item === "string") checkText(field, item, limit.each);
        else if (item && typeof item === "object") {
          for (const v of Object.values(item)) if (typeof v === "string") checkText(field, v, limit.each);
        }
      }
    } else if (value && typeof value === "object" && field !== "actor") {
      for (const [k, v] of Object.entries(value)) if (typeof v === "string") checkText(`${field}.${k}`, v, TEXT_LIMITS[k] ?? 500);
    }
  }
}
