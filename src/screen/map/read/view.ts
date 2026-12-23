// PLA-I110-2: what the map reader sees of a project: the paths of one commit and a way to read a file's text. Read from
// git at the start branch's commit (the same ls-tree / cat-file Marca uses, src/brand/logos.ts), never from the working
// tree, and nothing in the repo is ever run: no install, no build, no dev server.
import { listTree, readBlob, type Git } from "../../../brand/logos.js";

export type RepoView = {
  /** Every file at the commit. */
  paths: Set<string>;
  /** The file's text, or null when it is not there or too big to be source. */
  read: (file: string) => Promise<string | null>;
};

/** Files bigger than this are not source anyone wrote by hand (bundles, fixtures): they are not parsed. */
export const MAX_SOURCE_BYTES = 512 * 1024;
const GIT_AT_ONCE = 8;

export async function gitView(git: Git, repo: string, commit: string): Promise<RepoView> {
  const tree = await listTree(git, repo, commit);
  const cache = new Map<string, Promise<string | null>>();
  // A few git processes at a time: a wave of the import graph can ask for hundreds of files at once.
  let running = 0;
  const waiting: (() => void)[] = [];
  const slot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (running >= GIT_AT_ONCE) await new Promise<void>((r) => waiting.push(r));
    running++;
    try {
      return await fn();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  return {
    paths: new Set(tree.keys()),
    read: (file) => {
      let hit = cache.get(file);
      if (!hit) {
        const size = tree.get(file);
        hit = size === undefined || size > MAX_SOURCE_BYTES ? Promise.resolve(null) : slot(() => readBlob(git, repo, commit, file)).then((b) => (b ? b.toString("utf8") : null));
        cache.set(file, hit);
      }
      return hit;
    },
  };
}

/** JSON with comments and trailing commas, as tsconfig.json and package.json are written; null when it still fails. */
export function parseJsonc(text: string): unknown {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      const end = stringEnd(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
}

function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}
