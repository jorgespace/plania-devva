// PLA-I87-13: one dependency install per project at a time. In a real run QA (in the builder's checkout) and the
// delivery copy started within two seconds of each other and both installed the same project; QA's install broke
// halfway, left node_modules empty, and every later check failed on code that was fine. The copy's install and QA's
// install step take this lock; other projects never wait on it.
const chains = new Map<string, Promise<void>>();

export async function withInstallLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
  const before = chains.get(slug) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const chain = before.then(() => mine);
  chains.set(slug, chain);
  await before;
  try {
    return await fn();
  } finally {
    release();
    if (chains.get(slug) === chain) chains.delete(slug);
  }
}

// A verify-list step that installs dependencies: named install, or a package manager's install command.
export function isInstallStep(v: { name?: string | null; command: string }): boolean {
  return /^install$/i.test((v.name ?? "").trim()) || /\b(npm (ci|install|i)|pnpm (install|i)|yarn( install)?|bun install)\b/.test(v.command.trim().split(/\s*(&&|;)\s*/)[0] ?? "");
}
