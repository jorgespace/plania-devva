# Rubric

Score each draft on these, in this order. A draft that fails one of the first three is not kept.

1. **Worst case named.** It says concretely what the worst outcome is and who it hurts. "Nothing" or
   "low risk" is a fail.
2. **Way back stated.** It says how to take it back, or says plainly that it cannot be taken back and
   what is lost. A way back that the critic showed does not work is a fail.
3. **Inside the pinned decisions.** It breaks none of the decisions the owner pinned.
4. **Fits the facts.** It uses the facts given and contradicts none of them.
5. **Smaller worst case.** Between two drafts that pass 1 to 4, the one whose worst case is smaller,
   or rarer, ranks higher.
6. **Easier to follow.** The owner can understand it without help.

Keep two ways only when they differ in something the owner would weigh (for example a smaller worst
case against much more work). When one way is better on every line, keep only that one.

Plania's code checks, which run on your answer whatever you write:

- at most two options, each from a draft that exists;
- each option has a worst case;
- each option says how to undo it, or says it cannot be undone;
- no option contradicts a pinned decision, and every pinned decision is answered for;
- the pick is one of the options and the reason is one sentence;
- every text is plain words in the owner's language: no ticket keys, branch names, commands, code,
  file names or variable names.
