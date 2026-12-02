// PLA-183: how a run writes to Plania. The prompt used to name only the session, so runs guessed actor.agent (their
// role, «taller») and the run's token refused it with ACTOR_MISMATCH: one lost call per run, 121 in 224 logs. Every
// run prompt says it the same way, and keeps the «actor session_id <id>» prefix the canary and tests read.
export const runActor = (sessionId: string): string =>
  `actor session_id ${sessionId} (leave agent and machine out: this run's token fills them, and any other agent name is refused)`;
