## Plan these ideas (from the Morning brief, {{BRIEF_DATE}})

The owner picked these ideas in the Morning brief and pressed "Send to Plania": a yes to PLAN them now, not to
build them. Request: {{REQUEST_ID}}.

{{IDEAS}}

For each idea, in this project ({{PROJECT_SLUG}}):
1. Read first: the project goal, the open initiatives and ideas (list_tasks with search) and the pinned decisions.
2. Choose ONE shape (your role prompt, «Choose the shape», says when each fits) and create only what it needs:
   - ticket: one small change. One standalone ticket (no parent_key).
   - extend: it belongs to an open initiative. New tickets under that initiative (parent_key).
   - initiative: several phases. create_task kind "initiative" (base_branch "sandbox", plan in scope), attach_doc
     "Plan" with ## Description / ## Steps / ## Sketch link / ## Affected code and impacts / ## Risks / ## Cost /
     ## Split assessment / ## Done when, then one ticket per phase.
   - research_first or sketch_first: too open to plan. The idea only, with its stage moved to research or design.
   - duplicate: an open idea or initiative already covers it. Create nothing.
   - not_now: it does not fit the goal or a pinned decision now. Create nothing; say why.
3. Except for duplicate and not_now, create_task kind "idea" with the title and attach_doc "Idea" on it:
   ## Problem / ## Who it is for / ## Why now / ## Constraints. Move its stage as far as its docs allow, and
   set promoted_to to the initiative (initiative, extend) or the standalone ticket (ticket).
4. Every ticket: scope, executable checks, priority P2, work_type code unless ops or research, status "Backlog",
   NEVER "Ready" (Ready work starts on its own). Real repo paths you read go in Affected code. Cost: "$0", or the
   paid item marked "needs the owner's yes".
5. Do not use propose and do not ask the owner to choose: they already did.
6. Pass request_id "brief-plan:{{REQUEST_ID}}:<idea code>:<step>" on every write, so a retry repeats nothing.
   Steps: idea, idea-doc, shape (the stage move), initiative, plan-doc, ticket-1, ticket-2, ... (under a new or an
   existing initiative, or standalone), promoted, constraints, and line (your closing line, with the first code).
   For example "brief-plan:{{REQUEST_ID}}:{{FIRST_CODE}}:idea".
7. End with ONE thread line, one entry per idea, an optional ": why" after each. Copy this form exactly, in these
   English words and with the full request id, even when the rest of your message is in Spanish (Plania reads it):
   "Brief plan {{REQUEST_ID}}: W1 -> ticket ABC-31; W2 -> extend ABC-I14 (ABC-I14-6, ABC-I14-7); W3 -> initiative ABC-I19 (4 tickets); W4 -> sketch first ABC-IDEA9; W5 -> duplicate of ABC-IDEA7; W6 -> not now: <reason>."
A cross-app idea (code X…) is planned here: name each affected project in the Plan doc; tickets here only.
