// PLA-I3-10 (Video de prueba): record_clip, the verifier's short clip per behaviour (src/world/clips.ts, docs/world.md).
// An addition; no existing tool changes. Who may call it is decided from the connection's own run token (callerOf),
// never from the actor a caller sends. No MCP tool reads a clip back: only the owner's screen shows it.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { CLIP_MAX_FRAMES, CLIP_MAX_MS, FRAME_MAX_MS, FRAME_MIN_MS } from "../captures/clip.js";
import { recordClip, type ClipInput } from "../world/clips.js";
import { callerOf } from "../world/records.js";
import type { Ctx } from "./tx.js";

type ActorIn = { agent?: string; session_id: string; machine?: string; model?: string };
type WriteCtx = (tool: string, input: { actor: ActorIn; request_id?: string; verbose?: boolean }, identity: Identity | undefined) => Ctx;

export const registerClipTools = (
  server: McpServer,
  host: {
    db: Db;
    identity: Identity | undefined;
    writeCtx: WriteCtx;
    actor: z.ZodType;
    request_id: z.ZodType;
    run: (fn: () => Promise<unknown>) => Promise<CallToolResult>;
    write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false };
  },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, write } = host;
  const file = z.string().min(1).max(200);
  server.registerTool(
    "record_clip",
    {
      description: [
        "Verifier runs only (the QA lane's run, by its own token, and never the run that holds the ticket; VERIFIER_ONLY otherwise): record the short clip the owner watches on the delivery card for one approved behaviour of the ticket, on a project with the world on (WORLD_OFF otherwise).",
        "Take the frames from the change's preview (open_world) with its invented people: each frame is the old version and the new version at the same moment, as two PNG files saved in the change's video folder (<worktrees root>/<project>/_mundo-<KEY>-video/), named here relative to it; ms is how long the frame stays on screen.",
        `Under ${CLIP_MAX_MS / 1000} seconds in all, 1 to ${CLIP_MAX_FRAMES} frames, ${FRAME_MIN_MS}-${FRAME_MAX_MS} ms each, both sides in every frame and not the same picture on both throughout (CLIP_INVALID with the reason).`,
        "Cite the results it shows: old_result_id, the latest old run of one of the behaviour's scenarios, failing, and new_result_id, the latest new run of the same scenario, passing (CLIP_NOT_PROOF otherwise). The caption is the behaviour's own text; never put a step or a check in a frame.",
      ].join(" "),
      inputSchema: {
        project: z.string().min(1).describe("Project slug, e.g. tienda"),
        actor,
        request_id,
        key: z.string().min(1).describe("Human key, e.g. TND-01-F2"),
        behaviour_id: z.string().min(1),
        old_result_id: z.string().min(1).describe("The scenario's latest result on the old version: failed"),
        new_result_id: z.string().min(1).describe("The same scenario's latest result on the new version: passed"),
        frames: z
          .array(z.object({ old: file.describe("PNG of the old version, in the video folder"), new: file.describe("PNG of the new version, in the video folder"), ms: z.number().int() }))
          .min(1)
          .max(CLIP_MAX_FRAMES),
      },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as ClipInput & { actor: ActorIn; request_id?: string };
        return recordClip(db, input, await callerOf(db, { identity }), writeCtx("record_clip", input, identity));
      }),
  );
};
