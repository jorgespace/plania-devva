// PLA-I110-2: the app's import graph, built lazily: a file is read and parsed the first time a screen reaches it.
import type { Resolver } from "./resolve.js";
import { cleanAddress, emptyFacts, HOLE, isAddress, NAME_TOKEN, scanSource, SOURCE, type FileFacts } from "./scan.js";
import type { RepoView } from "./view.js";

export class ImportGraph {
  private facts = new Map<string, Promise<FileFacts>>();
  private deps = new Map<string, Promise<string[]>>();
  constructor(
    private view: RepoView,
    private resolve: Resolver,
  ) {}

  /** What one file imports and where it sends people; nothing for a file that is not source. */
  factsOf(file: string): Promise<FileFacts> {
    let hit = this.facts.get(file);
    if (!hit) {
      hit = SOURCE.test(file) ? this.view.read(file).then((t) => (t === null ? emptyFacts() : scanSource(file, t))) : Promise.resolve(emptyFacts());
      this.facts.set(file, hit);
    }
    return hit;
  }

  /** The repo files one file imports (styles included), resolved. */
  depsOf(file: string): Promise<string[]> {
    let hit = this.deps.get(file);
    if (!hit) {
      hit = this.factsOf(file).then((f) => [...new Set(f.imports.map((s) => this.resolve(file, s)).filter((x): x is string => !!x && x !== file))]);
      this.deps.set(file, hit);
    }
    return hit;
  }

  /** The addresses a file sends people to, its names filled in from constants; in source order, each once. */
  async targetsOf(file: string, which: "targets" | "redirects" = "targets"): Promise<string[]> {
    const facts = await this.factsOf(file);
    const out: string[] = [];
    for (const t of facts[which]) {
      const v = await this.fill(file, t, 0);
      if (isAddress(v) && !out.includes(cleanAddress(v))) out.push(cleanAddress(v));
    }
    return out;
  }

  /** A NAME token becomes the constant it names (here, or in the module it is imported from); an unknown one, a HOLE. */
  private async fill(file: string, text: string, depth: number): Promise<string> {
    if (!text.includes("\u0002")) return text;
    const facts = await this.factsOf(file);
    let out = "";
    let last = 0;
    for (const m of text.matchAll(NAME_TOKEN)) {
      out += text.slice(last, m.index);
      last = m.index! + m[0].length;
      const name = m[1]!;
      let value: string | null = null;
      if (depth < 4 && facts.consts[name] !== undefined) value = await this.fill(file, facts.consts[name]!, depth + 1);
      else if (depth < 4 && facts.names[name]) {
        const [spec, exported] = facts.names[name]!;
        const from = this.resolve(file, spec);
        const c = from ? (await this.factsOf(from)).consts[exported] : undefined;
        if (from && c !== undefined) value = await this.fill(from, c, depth + 1);
      }
      out += value ?? HOLE;
    }
    return out + text.slice(last);
  }

  /** Every file reached from the roots through imports, the roots included; a file in stop is kept but not followed. */
  async reach(roots: string[], stop?: Set<string>): Promise<Set<string>> {
    const seen = new Set<string>();
    let wave = roots.filter((r) => this.view.paths.has(r));
    while (wave.length) {
      const next: string[] = [];
      for (const f of wave) if (!seen.has(f)) seen.add(f);
      const all = await Promise.all(wave.filter((f) => !stop?.has(f)).map((f) => this.depsOf(f)));
      for (const ds of all) for (const d of ds) if (!seen.has(d)) next.push(d);
      wave = [...new Set(next)];
    }
    return seen;
  }
}
