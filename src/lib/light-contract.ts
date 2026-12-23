/**
 * LightSnapshot contract: everything Plania local is allowed to send to Light.
 *
 * This is the ORIGINAL (Plania Light, phase 1). Light (the plania-live repo) keeps a COPY at
 * src/contract/light-contract.ts with the same SCHEMA_VERSION and shape: once both sides are live, a change here means
 * bumping SCHEMA_VERSION and updating that copy. Every schema is `.strict()`: one extra field
 * fails validation on both sides, so nothing outside this list can leave the Mac by accident.
 * Built by src/light/snapshot.ts; sent by src/jobs/light-sync.ts.
 */
import { z } from "zod";

// PLA-366: v2 adds next_beat_by. v3 adds key, since and about to each Te toca item. PLA-I122: v4 adds the card behind
// each Te toca item, what became of the owner's answers, and (in the answer) those answers and the photos Light lacks.
export const SCHEMA_VERSION = 4;

const TITLE_MAX = 200;
const LINE_MAX = 200;

const isoDate = z.iso.datetime({ offset: true });
/**
 * Plania keys (src/mcp/keys.ts): FIL-57 (a ticket), FIL-I3 (an initiative), FIL-I3-2 (its step), FIL-IDEA4 (an
 * idea). Light never stores Plania's internal UUIDs.
 */
export const planiaKey = z.string().regex(/^[A-Z][A-Z0-9]{1,9}-(?:IDEA\d{1,6}|I\d{1,6}(?:-\d{1,6})?|\d{1,6})$/);
const title = z.string().min(1).max(TITLE_MAX);

export const RAIL_COLUMNS = [
  "idea",
  "research",
  "design",
  "plan",
  "list",
  "build",
  "review",
] as const;

export const IDEA_STAGES = ["idea", "research", "design", "planning", "ready"] as const;

export const initiativeSchema = z
  .object({
    key: planiaKey,
    title,
    status: z.string().max(40),
    next_action: z.string().max(LINE_MAX).nullable(),
    pr: z
      .object({
        number: z.number().int().positive(),
        state: z.enum(["open", "draft", "merged", "closed"]),
        url: z.url({ hostname: /^github\.com$/ }),
      })
      .strict()
      .nullable(),
    updated_at: isoDate,
  })
  .strict();

export const ideaSchema = z
  .object({
    key: planiaKey,
    title,
    stage: z.enum(IDEA_STAGES),
    from_light: z.boolean(),
    updated_at: isoDate,
  })
  .strict();

export const runningSchema = z
  .object({
    agent: z.string().min(1).max(60),
    role: z.string().max(40),
    task_key: planiaKey,
    since: isoDate,
  })
  .strict();

export const CARD_BODY_MAX = 4000;
export const CARD_TEXT_MAX = 400;
/** What the owner writes in an answer or a comment. */
export const ANSWER_TEXT_MAX = 2000;
export const CARD_PHOTOS_MAX = 24;

/**
 * What may be answered from Light. approve («Se ve bien», accept, start a plan), choose (one option) and reply (words
 * for a question) decide something, so Light asks for a passkey; changes («Quiero cambios») approves nothing.
 */
export const CARD_ACTIONS = ["approve", "changes", "choose", "reply"] as const;
/** Checked on Light, where the passkey is. @public */
export const PASSKEY_ACTIONS: readonly (typeof CARD_ACTIONS)[number][] = ["approve", "choose", "reply"];

/** A photo of the change. Its bytes travel apart (POST /api/photos), only while its card waits. */
export const cardPhotoSchema = z
  .object({
    id: z.uuid(),
    label: z.string().min(1).max(80),
    viewport: z.enum(["phone", "desktop"]),
    w: z.number().int().positive(),
    h: z.number().int().positive(),
    /** The part the change is in, as fractions of the picture, so a thumbnail can frame it. */
    part: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) })
      .strict()
      .nullable(),
    /** Taken before the owner last asked for changes. */
    old: z.boolean(),
  })
  .strict();

/**
 * v4: everything the owner reads before answering. `id` names the waiting thing and `rev` what it said: both are made
 * from Plania's own ids and words, never those ids themselves. An answer carries the two, and Plania applies it only
 * when `rev` is still what the card says.
 */
export const cardSchema = z
  .object({
    id: z.uuid(),
    rev: z.uuid(),
    body: z.string().max(CARD_BODY_MAX),
    options: z
      .array(
        z
          .object({ n: z.number().int().positive(), label: z.string().min(1).max(TITLE_MAX), recommended: z.boolean(), effect: z.string().max(CARD_TEXT_MAX).nullable(), cost: z.string().max(CARD_TEXT_MAX).nullable() })
          .strict(),
      )
      .max(12),
    actions: z.array(z.enum(CARD_ACTIONS)),
    /** What approve does: goes into the test copy, is just accepted, or starts the work. Never publishes. */
    effect: z.enum(["test_copy", "accept", "start"]).nullable(),
    /** Why approve is not offered yet (the tests still run), in Plania's words. */
    hold: z.string().max(CARD_TEXT_MAX).nullable(),
    changed: z.array(z.object({ title, line: z.string().max(CARD_TEXT_MAX).nullable() }).strict()).max(30),
    assumed: z.array(z.string().min(1).max(CARD_TEXT_MAX)).max(20),
    findings: z.array(z.string().min(1).max(CARD_TEXT_MAX)).max(20),
    /** The owner's earlier answers on the same thing, newest first. */
    rounds: z.array(z.object({ n: z.number().int().positive(), at: isoDate, said: z.string().min(1).max(CARD_TEXT_MAX) }).strict()).max(5),
    /** This round's number; null when the thing has no rounds. */
    round: z.number().int().positive().nullable(),
    photos: z.array(cardPhotoSchema).max(CARD_PHOTOS_MAX),
  })
  .strict();

export type Card = z.infer<typeof cardSchema>;
export type CardAction = (typeof CARD_ACTIONS)[number];

export const teTocaSchema = z
  .object({
    count: z.number().int().nonnegative(),
    items: z.array(
      z
        .object({
          // step: something the owner does himself (a step or an action Plania cannot do for him).
          kind: z.enum(["question", "plan", "delivery", "step"]),
          title,
          column: z.enum(RAIL_COLUMNS),
          // v3: the ticket or step it belongs to (FIL-57), when there is one.
          key: planiaKey.nullable(),
          // v3: since when it waits on the owner.
          since: isoDate.nullable(),
          // v3: that ticket's or step's own title, when it says something the item's title does not (a step's title
          // is the instruction an agent wrote; this is what the work is called).
          about: title.nullable(),
          // v4: the whole card; null for a thing Plania has no card for.
          card: cardSchema.nullable(),
        })
        .strict(),
    ),
  })
  .strict();

const railColumnSchema = z
  .object({
    count: z.number().int().nonnegative(),
    in_progress: z.boolean(),
  })
  .strict();

export const railSchema = z
  .object({
    columns: z
      .object(
        Object.fromEntries(RAIL_COLUMNS.map((c) => [c, railColumnSchema])) as Record<
          (typeof RAIL_COLUMNS)[number],
          typeof railColumnSchema
        >,
      )
      .strict(),
    next_key: planiaKey.nullable(),
    paused: z.boolean(),
  })
  .strict();

export const projectDataSchema = z
  .object({
    initiatives: z.array(initiativeSchema),
    ideas: z.array(ideaSchema),
    running: z.array(runningSchema),
    te_toca: teTocaSchema,
    rail: railSchema,
  })
  .strict();

export const projectSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
    title,
    headline: z.string().max(LINE_MAX),
    paused: z.boolean(),
    changed_at: isoDate,
    data: projectDataSchema,
  })
  .strict();

export const activitySchema = z
  .object({
    project_slug: projectSchema.shape.slug,
    at: isoDate,
    kind: z.string().min(1).max(40),
    line: z.string().min(1).max(LINE_MAX),
  })
  .strict();

/**
 * What Plania did with ideas it picked up from Light in earlier syncs.
 * Light keeps handing an idea back until Plania acknowledges it as `received`,
 * so a lost sync response never loses an idea.
 */
export const ideaUpdateSchema = z
  .discriminatedUnion("status", [
    z.object({ id: z.uuid(), status: z.literal("received") }).strict(),
    z.object({ id: z.uuid(), status: z.literal("accepted"), plania_key: planiaKey }).strict(),
    z.object({ id: z.uuid(), status: z.literal("discarded") }).strict(),
  ]);

/**
 * v4: why Plania did not apply an answer. gone: nothing waits there any more. late: it was already answered. changed:
 * a newer version arrived after the one the owner saw. held: approving has to wait (its tests). not_allowed: that is
 * not something Light may answer. failed: Plania tried and could not.
 */
export const ANSWER_REFUSALS = ["gone", "late", "changed", "held", "not_allowed", "failed"] as const;

/** What Plania did with answers and comments it picked up; like ideas, handed back until acknowledged. */
export const answerUpdateSchema = z.discriminatedUnion("status", [
  z.object({ id: z.uuid(), status: z.literal("received") }).strict(),
  z.object({ id: z.uuid(), status: z.literal("applied") }).strict(),
  z.object({ id: z.uuid(), status: z.literal("refused"), reason: z.enum(ANSWER_REFUSALS) }).strict(),
]);

export const lightSnapshotSchema = z
  .object({
    schema_version: z.literal(SCHEMA_VERSION),
    plania_version: z.string().max(40),
    /** true for a heartbeat with no domain changes (every 30 s while Plania works, up to 60 min apart while idle). */
    heartbeat: z.boolean(),
    sent_at: isoDate,
    /**
     * The latest time the next send goes out, given the gap Plania chose (v2). Light warns that Plania went quiet
     * only once this has passed, plus a grace.
     */
    next_beat_by: isoDate,
    totals: z
      .object({
        in_review: z.number().int().nonnegative(),
        open: z.number().int().nonnegative(),
        done: z.number().int().nonnegative(),
      })
      .strict(),
    /** The two big lines on the home screen, already written by Plania. */
    headline: z
      .object({ primary: z.string().max(LINE_MAX), waiting: z.string().max(LINE_MAX) })
      .strict(),
    projects: z.array(projectSchema),
    activity: z.array(activitySchema).max(300),
    idea_updates: z.array(ideaUpdateSchema),
    answer_updates: z.array(answerUpdateSchema),
  })
  .strict();

export type LightSnapshot = z.infer<typeof lightSnapshotSchema>;
export type ProjectData = z.infer<typeof projectDataSchema>;

/** Ideas Light hands back in the /api/sync response. */
export const pendingIdeaSchema = z
  .object({
    id: z.uuid(),
    project_slug: projectSchema.shape.slug,
    text: z.string().min(1).max(2000),
    source: z.enum(["screen", "mcp"]),
    created_at: isoDate,
  })
  .strict();

const answerText = z.string().min(1).max(ANSWER_TEXT_MAX);
const answerBase = { id: z.uuid(), project_slug: projectSchema.shape.slug, created_at: isoDate };
const toCard = { ...answerBase, card: z.uuid(), rev: z.uuid() };

/** v4: the owner's answers and comments, handed back in the /api/sync response until Plania acknowledges them. */
export const pendingAnswerSchema = z.discriminatedUnion("action", [
  z.object({ ...toCard, action: z.literal("approve") }).strict(),
  z.object({ ...toCard, action: z.literal("changes"), text: answerText }).strict(),
  z.object({ ...toCard, action: z.literal("choose"), option: z.number().int().positive() }).strict(),
  z.object({ ...toCard, action: z.literal("reply"), text: answerText }).strict(),
  z.object({ ...answerBase, action: z.literal("comment"), key: planiaKey, text: answerText }).strict(),
]);
export type PendingAnswer = z.infer<typeof pendingAnswerSchema>;

export const syncResponseSchema = z
  .object({
    ok: z.literal(true),
    schema_version: z.literal(SCHEMA_VERSION),
    pending_ideas: z.array(pendingIdeaSchema),
    pending_answers: z.array(pendingAnswerSchema),
    /** Photos of the cards just sent that Light does not hold yet: Plania uploads each to /api/photos. */
    wanted_photos: z.array(z.uuid()),
  })
  .strict();

export const PHOTO_BYTES_MAX = 700_000;
/** v4: POST /api/photos, signed like a sync. One photo at a time, as base64 JPEG. @public */
export const photoUploadSchema = z
  .object({ schema_version: z.literal(SCHEMA_VERSION), id: z.uuid(), jpeg: z.base64().max(Math.ceil(PHOTO_BYTES_MAX / 3) * 4) })
  .strict();

/** v4: POST /api/pending, signed like a sync: whether something waits for Plania. Asked often, so it carries nothing else. @public */
export const pendingAskSchema = z.object({ schema_version: z.literal(SCHEMA_VERSION), ask: z.literal("pending") }).strict();
export const pendingStateSchema = z.object({ ok: z.literal(true), pending: z.boolean() }).strict();

export type SyncResponse = z.infer<typeof syncResponseSchema>;
