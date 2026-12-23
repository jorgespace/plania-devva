// PLA-I110-5: the app map for agents. app_map (read) gives a project's map as Plania last read it from the code: its
// parts, its screens, one screen's files, the links between screens, and the screens a list of changed files reaches.
// name_map_parts (write) is how the product owner proposes each part's name in the owner's words; the owner confirms
// or renames them on the Mapa door («Renombrar partes»), and a proposal never replaces the owner's name.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { nameParts, PART_NAME_MAX, type PartNameInput } from "../screen/map/names.js";
import { screensReached } from "../screen/map/reach.js";
import { mapRead } from "../screen/map/store.js";
import { ToolError } from "./errors.js";
import { findProject } from "./queries.js";
import type { Ctx } from "./tx.js";

export const APP_MAP_FILES_MAX = 500;

export type AppMapInput = { project: string; screen?: string; files?: string[] };

/** The map as agents read it (snake_case, like every tool's answer). */
export async function appMap(db: Db, input: AppMapInput) {
  const p = await findProject(db, input.project);
  const r = (await mapRead(db, p.slug))!;
  if (!r.read) throw new ToolError("MAP_NOT_READ");
  const m = r.read;
  const one = input.screen === undefined ? null : m.screens.find((s) => s.route === input.screen);
  if (input.screen !== undefined && !one) throw new ToolError("INVALID_FILTER", { field: "screen", hint: "a route of the map's screens, as app_map lists them" });
  return {
    project: p.slug,
    status: m.status,
    framework: m.framework,
    commit: m.commit,
    read_at: m.readAt,
    error: m.error,
    home: m.home,
    parts: m.parts.map((x) => ({ key: x.key, name: x.name, name_by: x.nameBy, place: x.place, menu_order: x.menuOrder, screens: x.screens })),
    screens: m.screens.map((s) => ({ route: s.route, part: s.part, file: s.file, file_count: s.files.length })),
    links: m.links,
    ...(one ? { screen: { route: one.route, part: one.part, file: one.file, files: one.files } } : {}),
    ...(input.files ? { reached: await screensReached(db, p.id, input.files) } : {}),
  };
}

export const registerAppMapTools = (
  server: McpServer,
  host: {
    db: Db;
    identity: Identity | undefined;
    writeCtx: (tool: string, input: never, identity: Identity | undefined) => Ctx;
    actor: z.ZodType;
    request_id: z.ZodType;
    run: (fn: () => Promise<unknown>) => Promise<CallToolResult>;
    readOnly: { readOnlyHint: true; openWorldHint: false };
    write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false };
  },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, readOnly, write } = host;
  server.registerTool(
    "app_map",
    {
      description: [
        "The project's app map, as Plania last read it from the start branch's code without running the app (re-read on every merge into it).",
        "status ok, sin_pantallas (no Next app folder and no React Router) or error; framework, commit, read_at, home (the home page's route).",
        "parts: key, name, name_by (reader: from its route; po: a name the product owner proposed; owner: the owner's own), place (inicio the home page, barra a tab of the app's menu bar with menu_order, abre opened from the app, fuera arrives from outside such as sign-in or a shared link, pocos used by few such as admin) and screens (how many).",
        "screens: route, part, file (the file that declares it) and file_count; links: {from, to} between screens' routes.",
        "screen: a route to get that screen's files (its page, its layouts and everything they import).",
        `files: repo-relative paths (at most ${APP_MAP_FILES_MAX}), e.g. a change's files: reached lists every screen that carries any of them {route, part, file, files: which of yours}. A file no screen carries reaches none.`,
        "MAP_NOT_READ when the map was never read. Read-only.",
      ].join(" "),
      inputSchema: {
        project: z.string().min(1).describe("Project slug, e.g. tienda"),
        screen: z.string().min(1).max(300).optional().describe("A screen's route, for its files"),
        files: z.array(z.string().min(1).max(500)).max(APP_MAP_FILES_MAX).optional().describe("Repo-relative files: which screens they reach"),
      },
      annotations: readOnly,
    },
    (input) => run(() => appMap(db, input as AppMapInput)),
  );

  server.registerTool(
    "name_map_parts",
    {
      description: [
        "Propose names for the parts of the project's app map, in the owner's words and language: what he calls that part of his app (two or three words), never a route, a file or a key.",
        "names: [{part: the key app_map gives, name}]. They are proposals (name_by po): the owner sees them on the Mapa door and confirms or renames each. A part the owner already named is kept as he named it (kept lists them); proposing again replaces your earlier proposal.",
        `Refusals, nothing named: MAP_NOT_READ (no map yet), MAP_PART_UNKNOWN (a key the current map does not have), MAP_PART_NAME (empty or over ${PART_NAME_MAX} characters).`,
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        project: z.string().min(1),
        names: z
          .array(z.object({ part: z.string().min(1).max(120), name: z.string().max(PART_NAME_MAX * 2) }).strict())
          .min(1)
          .max(60)
          .describe("One name per part key"),
      },
      annotations: write,
    },
    (raw) =>
      run(() => {
        const input = raw as { project: string; names: PartNameInput[]; actor: Ctx["actor"]; request_id?: string };
        return nameParts(db, input.project, input.names, "po", writeCtx("name_map_parts", input as never, identity));
      }),
  );
};
