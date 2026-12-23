// PLA-I46-9: the QA lane's per-project settings (projects.settings.qa, set with set_project). Stored in Plania,
// never in the app repo. verify is the list QA runs on every delivery, in order, in the delivery's checkout.
import { z } from "zod";

const NAME = /^[a-z0-9][a-z0-9 _-]{0,39}$/i;

const verifyItem = z
  .object({
    // Shown on the evidence card: "test", "typecheck", "lint".
    name: z.string().trim().regex(NAME, "letters, digits, spaces, dashes"),
    // Run with sh -c in the checkout, with the shell basics only (never Plania's env).
    command: z.string().trim().min(1).max(300),
    timeout_minutes: z.number().int().min(1).max(60).optional(),
    // PLA-I99-2: when it runs. step (the default, also when absent): on every delivery. close: once, when an
    // initiative's last step is delivered, on its branch (src/runner/close.ts). A standalone ticket runs both.
    when: z.enum(["step", "close"]).optional(),
    // PLA-I108-9: the quick form of this check for one step of an initiative on one branch: {files} is replaced by the
    // files the step's own commits changed (lint of those files, the tests related to them). Absent: the step runs the
    // command whole. The whole command always runs once on the initiative's final commit (src/runner/delivery-list.ts).
    step_command: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

export const qaSettingsSchema = z
  .object({
    // false turns the lane off for the project even with a QA teammate.
    enabled: z.boolean().optional(),
    verify: z.array(verifyItem).max(8).default([]),
    // A change at or under small_lines (insertions + deletions against sandbox) runs the review on small_model.
    small_lines: z.number().int().min(0).max(100_000).optional(),
    small_model: z.string().trim().min(1).max(60).optional(),
    // The model for a bigger change; absent: the CLI's default.
    model: z.string().trim().min(1).max(60).optional(),
    // AUDIT-1: finish runs the verify list in the delivery's worktree and refuses a failing delivery (VERIFY_FAILED).
    // On unless false, when the list is not empty and the worktree is on this machine.
    verify_on_finish: z.boolean().optional(),
    // PLA-363: each initiative tests on its own copy of the test database (src/runner/test-db.ts). On unless false, for
    // a project whose tests use no database or must share one.
    own_test_db: z.boolean().optional(),
    // AUDIT-1: run after every file edit of a Taller run (a formatter or a quick typecheck), through a hook in the
    // run's own settings file. Nothing is written to the app repo.
    after_edit: z.object({ command: z.string().trim().min(1).max(300), timeout_seconds: z.number().int().min(1).max(600).optional() }).strict().optional(),
    // AUDIT-6: the QA run may start the test copy and walk through it with a browser. Off unless true.
    browser: z.boolean().optional(),
    // AUDIT-10: a delivery QA or the owner sent back queues one retro run that proposes one fix. Off unless true.
    retro: z.boolean().optional(),
    // PLA-I74-9: the host's production build runs as the last verify step by default (src/runner/build-step.ts).
    // Removing it takes the owner's reason, which Ajustes shows.
    no_build: z.object({ reason: z.string().trim().min(3, "say why").max(240) }).strict().optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    const names = new Set<string>();
    s.verify.forEach((v, i) => {
      if (names.has(v.name)) ctx.addIssue({ code: "custom", path: ["verify", i, "name"], message: "duplicate name" });
      names.add(v.name);
    });
  });

export type QaSettings = z.infer<typeof qaSettingsSchema>;

export const SMALL_LINES = 150;
export const SMALL_MODEL = "sonnet";

export function parseQaSettings(v: unknown): { ok: true; settings: QaSettings } | { ok: false; field: string; hint: string } {
  const r = qaSettingsSchema.safeParse(v);
  if (r.success) return { ok: true, settings: r.data };
  const issue = r.error.issues[0]!;
  return { ok: false, field: ["settings", "qa", ...issue.path].join("."), hint: issue.message };
}

// The model for a review of a change this size: small_model when small, else model (null: the CLI default).
export function modelFor(s: QaSettings | undefined, diffLines: number | null): string | null {
  const small = s?.small_lines ?? SMALL_LINES;
  if (diffLines !== null && diffLines <= small) return s?.small_model ?? SMALL_MODEL;
  return s?.model ?? null;
}
