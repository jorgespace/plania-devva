// PLA-I98-2: Plania's own rules, the ones CLAUDE.md states in prose, as an oxlint JS plugin (ESLint's rule shape).
// .oxlintrc.json loads it and scopes each rule to the files it is about; what exists today is in
// config/lint-baseline.json, so only new cases fail. A deliberate case says why:
// `// oxlint-disable-next-line plania/<rule> -- <why>`. test/i98-2-plania-rules.test.ts holds a fixture each rule fails.

const WRITES = new Set(["insert", "update", "delete"]);

/** `db.insert(...)`, `db.update(...)`, `db.delete(...)` on a handle named db: a write that skips writeTx. */
const writeThroughWriteTx = {
  meta: { type: "problem", docs: { description: "Writes go through writeTx (src/mcp/tx.ts): one transaction, its events and the bus." } },
  create(context) {
    return {
      CallExpression(node) {
        const c = node.callee;
        if (c.type !== "MemberExpression" || c.computed || c.property.type !== "Identifier" || !WRITES.has(c.property.name)) return;
        const o = c.object;
        const named = o.type === "Identifier" ? o.name : o.type === "MemberExpression" && !o.computed && o.property.type === "Identifier" ? o.property.name : null;
        if (named !== "db") return;
        context.report({ node, message: `db.${c.property.name}() writes outside writeTx: no event, no bus, no loop wake-up. Use writeTx (src/mcp/tx.ts).` });
      },
    };
  },
};

/** `throw new Error(...)` in a tool: register.ts passes any error that is not a ToolError through as free text. */
const toolErrorOnly = {
  meta: { type: "problem", docs: { description: "Tools throw ToolError with a code from src/mcp/errors.ts." } },
  create(context) {
    return {
      ThrowStatement(node) {
        const a = node.argument;
        if (a?.type === "NewExpression" && a.callee.type === "Identifier" && /^(Error|TypeError|RangeError)$/.test(a.callee.name)) {
          context.report({ node, message: `throw new ${a.callee.name}() in a tool reaches the agent as free text. Throw a ToolError with a code from src/mcp/errors.ts.` });
        }
      },
    };
  },
};

// The same shapes test/screen-words.test.ts checks on built cards: a ticket key, a branch, the word sandbox.
const KEY = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+(?:-\d+)*\b/;
const BRANCH = /\b(?:jl|plania|borrador|feat|fix)\/[a-z0-9][\w./-]*/;
const SANDBOX = /\bsandbox\b/i;

function screenText(context, node, text) {
  const hit = KEY.exec(text)?.[0] ?? BRANCH.exec(text)?.[0] ?? SANDBOX.exec(text)?.[0];
  if (hit) context.report({ node, message: `"${hit}" in words the owner reads: no ticket keys, branch names or the word sandbox on the screen.` });
}

/** A string in a words file that holds a ticket key, a branch name or the word sandbox. */
const noKeysInWords = {
  meta: { type: "problem", docs: { description: "Words the owner reads carry no ticket keys, branch names or the word sandbox." } },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value === "string") screenText(context, node, node.value);
      },
      TemplateElement(node) {
        screenText(context, node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

/** `new Date()` or `Date.now()` in a tool: dates are the server's (Postgres now()), never this process's clock. */
const serverDates = {
  meta: { type: "problem", docs: { description: "Dates in tools are the server's: sql`now()`, not this process's clock." } },
  create(context) {
    return {
      NewExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "Date" && node.arguments.length === 0) {
          context.report({ node, message: "new Date() in a tool reads this process's clock. Dates are the server's: use sql`now()`." });
        }
      },
      CallExpression(node) {
        const c = node.callee;
        if (c.type === "MemberExpression" && !c.computed && c.object.type === "Identifier" && c.object.name === "Date" && c.property.type === "Identifier" && c.property.name === "now") {
          context.report({ node, message: "Date.now() in a tool reads this process's clock. Dates are the server's: use sql`now()`." });
        }
      },
    };
  },
};

export default {
  meta: { name: "plania" },
  rules: {
    "write-through-writetx": writeThroughWriteTx,
    "tool-error-only": toolErrorOnly,
    "no-keys-in-words": noKeysInWords,
    "server-dates": serverDates,
  },
};
