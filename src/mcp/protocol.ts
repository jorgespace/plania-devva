// The working protocol. PLA-I95-1: Claude Code keeps only the first 4,096 characters of a server's instructions, so the
// server serves a short order of work (SERVER_TEXT) and the whole text (PROTOCOL) reaches a run in its system prompt
// (runner.ts) and any other client through get_memory {protocol: true}. Project-specific additions live in the
// project's rules (set_project). Bump PROTOCOL_VERSION whenever the text changes meaning.

import { personalize } from "../owner.js";

export const PROTOCOL_VERSION = "2.40";

// 2.40: PLA-I111-2 (la ruta a medida). An idea carries its own route: deliver_stage idea takes touches
// (screen|behaviour|internal) and route {research, design: {needed, why}}; Plania proposes one from the words and the
// owner's pictures, a skipped stop needs why (shown to the owner), and skipping Design on a screen is ROUTE_CONTRADICTS.
// set_task stage follows the route (STAGE_NOT_IN_ROUTE); a step back can put Design back on it. No route: the full path.
// PLA-I111-3: a plan's code step says cambio (se_ve | se_comporta | no_se_ve; se_ve true/false still read): se_ve needs
// a muestra, no_se_ve refuses one, se_comporta needs prueba (how to check it without a screen). PLA-I111-6: a step
// whose diff touches a screen on an idea whose route left Design out records route.mismatch; more than 2 of the last 10
// make Design the proposal's default. PLA-I111-4: where the app map was read, finish decides by the screens the diff
// reaches: only views of those count, a step planned to show nothing that reaches one needs a muestra (route.mismatch
// kind plan), a diff reaching none takes no muestra, and reached screens all photographed «igual» make the step internal.

// 2.39: PLA-I109 (photos of the change). No photo pass runs after finish any more, for any step: the builder's own look
// photos of the delivered commit are what the owner sees, framed on the part that changed. A plan's code step says
// se_ve (true only when the owner sees something change on a screen). Every muestra view names its part (scroll, or a
// #anchor in path: MUESTRA_PART_REQUIRED); a screen delivery needs a clean look photo of each view at desktop and phone
// with that part found (CHANGE_PHOTOS_MISSING, PHOTO_PART_MISSING); a se_ve false step sends no muestra
// (MUESTRA_NOT_EXPECTED). The close checks the pages and shows the owner no photos of them.

// 2.38: PLA-I108 (from the idea to published in half an hour). finish answers in seconds: the project's checks run after
// it, outside the run, on the delivered commit; it returns verification {state, commit, checks} and a failing check
// sends the step back to Ready with its output (VERIFY_FAILED only where the project keeps its checks inside finish).
// A step of an initiative on one branch is not photographed by itself: its visual items close with the builder's own
// look photos of the delivered commit. look and muestra views take as (another test account, by role), and finish
// refuses a view the test account could not open (MUESTRA_ACCESS). Where the owner put a kind of work at «Al final»,
// the product owner answers the team's questions that are not human_only.

// 2.37: PLA-I105 (the builder sees the screen it changes). look starts the app from the run's own worktree and answers
// stills; a visual item is ticked only by a visual result that carries stills; on a delivery with a muestra, visual
// items still open wait for the photo pass instead of holding finish; a builder never asks the owner to accept a
// visual item unseen (ASK_VISUAL_UNSEEN).

// 2.36: PLA-I99-11 (an initiative is one branch and one pull request, ADR 0022). A step of an initiative built on one
// branch commits on the initiative's branch, open_pr opens or reuses the initiative's one PR, and finish records the
// step's own commits; accepting such a step merges nothing (it lands with the initiative's PR).

// 2.35: PLA-I95 (what a run receives). The server instructions are a short order of work under Claude Code's 4,096
// character cut; the full protocol is in a run's system prompt and in get_memory {protocol: true}. Every run's prompt
// says its turn cap and minutes, and its system prompt ends with the stops to avoid.

// 2.34: PLA-I102 (the idea's tools). deliver_stage takes assumptions (research, design, planning) and sources (research,
// design), and the idea stage's decisions take importance and evidence; post_finding posts what a running idea stage
// finds as it goes; answer_consulta takes links, and Research answers the owner's questions about an idea.

// 2.33: PLA-I93-5 removed El mundo and the simulated users: propose_behaviour, list_behaviours, write_scenario,
// record_scenario_result, record_walk_replay, repair_walk_step, record_clip, open_world, close_world and
// record_simulated_result are gone, with their error codes. The text below did not name them.

// 2.25: propose_seat (PLA-I71-3). A PO proposes one more seat with its reason; only the owner's screen accepts or
// declines it, and an accepted seat arrives paused. Runs never create, move, pause or retire seats. The rules live in
// the tool's description (the text stays under 900 words). The old spellings of 2.24 are still read on input.

// 2.24: the owner has a name of their own (PLA-I2-14). Stored and wire values are neutral: status Needs owner, actor,
// origin and author owner, delegated_by_owner, a line that starts with "Owner:", needs_owner and waiting_owner, the
// audit code WAITING_ON_OWNER_FREE_TEXT. The text says "the owner", and reads as the owner's display name when they
// gave one (src/owner.ts). The first owner's spellings are still read on input until 2.25, with an OLD_SPELLING warning.

// 2.23: deliver_stage (AUDIT-8). An idea's stage is delivered as data that the server checks for content (no filler,
// an observable done_when, a filled out_of_scope, a try_it per step) and renders into the stage doc. A PO's open
// questions on an idea go with it as decisions: closed, with a recommended option that applies unless the owner
// changes it on his screen. Nothing waits on him. The text only names the tool (it stays under 900 words); the
// fields and refusals are in deliver_stage's description and in docs/bot-protocol.md.

// 2.22: finish carries a muestra (PLA-I52-1, El Probador). A delivery that changes the screen, on a project Plania
// photographs, cannot reach the owner without the views it touched, three steps to try it and one sentence.

// 2.21: the merge-gate, its scan pass (SCAN_REQUIRED) and the scan allowlist are gone (PLA-20). App-repo PRs
// merge like every other: never by an agent; the pollers set Merged.
// 2.20: app-repo merges go through pnpm merge-gate, then a scan pass on the scanned head (PLA-I38-2).
// 2.19: propose (PLA-I36-7/8). A PO proposes as data: a choice with what each option changes and costs, or the
// plan for one of the owner's orders (what it understood, steps with done-when, cost). With plan approval on, the
// PO makes no ticket for the order; Plania makes them when someone presses "Sí, empiecen".
// 2.18: the approval step is gone. Won't do and reopening are a direct move: a reason, and an agent
// also sends delegated_by_owner. A waiver is the reason alone. A lease does not wait. approval_id is ignored.
// 2.17: the old screen step was removed (PLA-I18). Ideas move stage by stage with only the stage doc checked.
// ask ignores a removed field from an older client and the reply says so. Old question rows stay as read-only history.
// 2.16: get_resume, list_projects and get_digest carry read-only readiness. Unknown data is caution.
// The screen shows the server's reason text, including ENV_UNKNOWN.
// 2.15: the screen still answers a human-only question with a click. When the owner is away, only
// actor agent plania-bot may record one answer he gave in his own chat, with message id and quote.
// The server cannot prove that caller or that message. 2.13 kept three sections, Start / Work /
// Finish, under 900 words. What a single tool already explains lives in that tool's description
// (register.ts); this text says the order and what never to do.
const PROTOCOL = `Plania protocol ${PROTOCOL_VERSION}. Plania is the source of the plan; product repos hold code and conventions, not plans. The tools you need most: start, finish, get_next, ask, register_footprint. Each tool's description carries its own rules and errors; this text is the order of work.

Identity. Every write takes actor {agent, session_id, machine, model}. Use one session_id for the whole session: it owns your claims. Never write as owner. An agent token fills agent and machine.

Start
1. Know your ticket? start {key, workspace {worktree_path, branch}}: it claims the ticket and returns the context in one call (initiative, tickets on the branch, your claims, pinned decisions, open questions, footprint, audit findings on your tickets, and any handoff note left for you). Read the pinned decisions before writing code.
2. No ticket yet? get_next offers one (P0 first, the owner's requests before others of their priority); then start it. When it offers a chore instead (an audit finding an agent can fix, a stale state_note), do the chore.
3. requests (in start, get_context, get_resume and get_next) are the owner's asks from the screen: read them first. A request is a sentence; whoever takes it writes its scope and checks.
4. Reading without working: get_resume (where the project stands), get_project (stack, settings, env, branches, the release step), get_memory (rules, docs, decisions), get_task. Watching all projects: get_digest, list_projects, get_running. get_resume, list_projects and get_digest include read-only readiness. Precedence: no_context (nothing to resume and no event in 14 days), then blocked (open blocker, red check, failed or lagging deploy on a review ticket, overlapping claims, or a human decision on that ticket), then caution (stale lease, owner missing from the machine, quiet claim, dirty or unknown worktree, ENV_UNKNOWN, stale note, pending or unreadable check, paused project, or a human decision elsewhere), else ready. Unknown or missing data is caution, never ready. The screen shows the server's reason text.

Work
5. Keep the lease: claim action heartbeat before it runs out (key "*" for every ticket you hold). A new session of yours reclaims it: take_over. Leaving mid-ticket: handoff {to, note, head_sha}.
6. Writes that change fields carry the version you read; STALE_VERSION means re-read, merge, retry. Notes need no version: prefer a note to rewriting scope. Several writes at once: batch.
7. Evidence is a record: add_result with what ran, the commit and the counts; check_ns ticks the checks it proves. A change to the screen is looked at, not assumed: look {key, views} starts the app from your own worktree and answers stills (open each file and look; two or three rounds of fix and look is normal). A view behind the login takes session: true, and as: "<role>" to see it as another of the project's test accounts. Never start the app or make a database by hand for that. Your photos are the ones the owner sees: name the part the change is in (every muestra view gives scroll, the CSS selector of the section that changed) and look at both sizes, desktop and phone. A check about what the screen shows is ticked only by a visual result that carries those stills (attachments: their image_url); any other result leaves it open (VISUAL_NEEDS_PHOTO). A check that will not be done: waive_check with the reason. The reason is the record at every status.
8. A PO's options, or its plan for an order: propose. Every code step of a plan says cambio: se_ve only when the owner will see something change on a screen (it then needs a muestra), se_comporta when the app does something new with no screen of its own (a mail, an export, a job: give prueba, how to check it in plain words), no_se_ve for logic, data or anything else he cannot see (no photos, no muestra). The older se_ve true/false is still read. Need the owner to decide? ask, about the app in plain words (commands, env variables, branches and check numbers are refused): the ticket waits in Needs owner. A human_only question is answered on the owner's screen. Where the owner put a kind of work at «Al final», the team's questions that are not human_only go to the project's product owner, who answers them itself with answer when Plania wakes it for one (the owner reads those answers at the end); nobody else answers for the owner. Away, they may tell actor agent plania-bot in their own chat; only that agent may call answer_delegated, for one named option, and only with delegated_by_owner {message_id, quote}. The server cannot prove the caller is that bot or that the message exists: the quote, the audit, the Delegada badge, one answer per question, and a screen kill switch (default on) are the controls. That tool cannot flip the switch. Any other agent, and the answer tool, is refused. Never forward an answer. Need them to do something? blocked_by human_action (a line that starts with "Owner:" becomes one and warns).
9. Started something that outlives the command (a dev server, a database copy, a container, a tunnel)? register_footprint with its teardown, and release_footprint once it is gone. Tests and builds are not registered. Never touch a live database for tests.
10. Decisions go to add_decision (one line, pinned if it must be kept); specs and plans to attach_doc, never a plan file on one machine; idea stages: deliver_stage (the idea stage also chooses the route: touches and route; a skipped stop needs why, and set_task stage then follows the route). Shared numbers (a migration): reserve_sequence. Shared things (a port, the production migrate step): lease_resource.

Finish
11. Commit, push, open the PR with open_pr, then finish {key, result, pr_url, branch, muestra}: the result and the move to In review land together. A screen change needs muestra {frase, vistas, pasos} (MUESTRA_REQUIRED). Every check must be done or waived (CHECKS_OPEN lists what is left) and the pass must name the branch head (EVIDENCE_STALE says which). Nothing photographs your step after finish: before it, commit, then look {key, views, datos} with every view of the muestra and its datos; finish refuses a screen delivery without a clean photo of each view at desktop and phone of that commit (CHANGE_PHOTOS_MISSING) or whose part was not found (PHOTO_PART_MISSING), and those photos close its visual checks (VISUAL_NEEDS_PHOTO names the views that lack one; never ask the owner to accept one unseen: ASK_VISUAL_UNSEEN). A step whose plan says se_ve false sends no muestra (MUESTRA_NOT_EXPECTED). Where the project's app map was read, the diff decides through it: only the views that open a screen the diff reaches count (look at those), a step planned to show nothing whose diff reaches a screen needs a muestra (MUESTRA_REQUIRED names the screens) and the miss reaches the owner, a diff that reaches no screen takes no muestra, and a step whose reached screens all photograph the same as before your change (look before changing them) is internal: its photos are dropped. finish answers in seconds: the project's checks (settings.qa.verify) run after it, outside your run, on a clean checkout of the commit you delivered, so commit everything first. It returns verification {state, commit, checks}: queued, or pass when that commit already passed them. If a check fails, the step comes back to Ready with the failing output in its note and your session is resumed: fix it, commit and finish again. VERIFY_FAILED comes only from a project that keeps its checks inside finish. A view the test account could not open at your last look is refused (MUESTRA_ACCESS: give it as, or fix the route, and look again). A step of an initiative built on one branch (the run says so) commits on the initiative's branch: open_pr opens or reuses the initiative's one PR, finish records the step's own commits, and accepting the step merges nothing: it lands when the initiative's PR merges.
12. The pollers move the ticket to Merged when the PR merges and to Released when the release target runs it. Never merge a PR, and never merge a release branch into another: a merged ticket waits in the release step until the owner ships it.
13. Close what you finished: set_task Done once it is Merged or Released, or In review with its PR merged. Ops and research close from any open status once results and checks are done. A code ticket closes with its pr_url (TASK_MISSING_PR_URL), or no_pr_reason when there was none. An initiative is Done once all its tickets are closed. Won't do and reopening a closed task need a reason. On screen that is enough. An agent also sends delegated_by_owner {message_id, quote}; without that evidence the move is HUMAN_ONLY. The move is logged and listed for review. The same kill switch as answer_delegated applies. Sending approval_id does nothing.
14. Leave the initiative current: finish's note (or set_task) updates its next_action.

Never type dates: the server stamps them. Pass request_id on writes you may retry. Errors come back as {error, status, ...detail}; 409 means the state moved or someone else holds it: re-read before deciding.`;

// PLA-I95-1: what the server serves as its instructions. Kept well under 4,096 characters (a test holds it there), so
// a client that cuts at that length still reads all of it, including where the rest is.
const SERVER_TEXT = `Plania protocol ${PROTOCOL_VERSION} (short). Plania is the source of the plan; product repos hold code and conventions, not plans. Each tool's description carries its own rules and errors. This is the order of work; the full protocol (steps 1 to 14) is in a Plania run's system prompt, and any other client reads it with get_memory {project, protocol: true} before its first write.

Identity: every write takes actor {agent, session_id, machine, model}; one session_id for the whole session. Never write as owner.

Start: start {key, workspace} claims a ticket and returns its context; read the pinned decisions first. No ticket? get_next. requests are the owner's asks from the screen: read them first. Reading only: get_resume, get_project, get_memory, get_task.

Work: heartbeat the lease (claim action heartbeat, key "*") before it runs out; leaving mid-ticket: handoff. Field writes carry the version you read (STALE_VERSION: re-read, retry). Evidence: add_result with what ran, the commit and the counts. The owner decides through ask, in plain words about the app; never answer a human question yourself. register_footprint for anything that outlives a command; never touch a live database for tests.

Finish: commit, push, open_pr, then finish {key, result, pr_url, branch, muestra}. The project's checks run after finish, outside your run (verification in its answer): a failing one sends the step back to Ready with its output. Never merge a PR: the pollers move tickets to Merged and Released. Close what you finished with set_task Done, and leave the initiative's next_action current.

Never type dates. Pass request_id on writes you may retry. 409 means the state moved: re-read before deciding.`;

const READ_ONLY = `This connection is read-only (a planning token): every read tool works; writes are not available. Hand your plan to a session with a write token.`;

/** The server's instructions: the short order of work (PLA-I95-1). */
export function instructions(readOnly: boolean): string {
  return personalize(readOnly ? `${SERVER_TEXT}\n\n${READ_ONLY}` : SERVER_TEXT);
}

/** The whole protocol, for a run's system prompt and get_memory {protocol: true} (PLA-I95-1). */
export function protocolText(readOnly = false): string {
  return personalize(readOnly ? `${PROTOCOL}\n\n${READ_ONLY}` : PROTOCOL);
}
