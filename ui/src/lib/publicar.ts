// PLA-82 (F-32): a release that carries database changes says so, and who migrates the app's own database.
// PLA-I2-10: its words in both languages.
// PLA-I68-1: two different databases, said apart. The copy Plania migrates is the local test copy, never production;
// production is migrated by whoever settings.release.prod_migrations names, and with nobody named Publicar waits.
import { envFocus } from "./camino-entornos.js";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type ProdMigrations = "deploy" | "owner" | "none";

export const PUBLICAR_WORDS = defineWords({
  es: {
    andMore: (shown: string, more: number) => `${shown} y ${more} más`,
    // PLA-I116-2: what Publicar ships, by what was asked.
    ships: (names: string[], rest: number) => `Lleva ${rest > 0 ? `${names.join(", ")} y ${rest} más` : names.join(" y ")}.`,
    steps: (n: number) => (n === 1 ? "1 paso" : `${n} pasos`),
    quote: (t: string) => `«${t}»`,
    carries: (n: number, list: string) => `Lleva ${n === 1 ? "un cambio" : `${n} cambios`} a la base de datos (${list}).`,
    copy: (title: string) => `Al publicar, Plania respalda la copia de prueba de ${title} en esta computadora y la migra.`,
    prod: {
      deploy: "En producción, el despliegue corre las migraciones.",
      owner: "En producción las corres tú después de publicar.",
      none: "Este proyecto no tiene base en producción que migrar.",
    } as Record<ProdMigrations, string>,
    prodUnset: (title: string) => `Nadie dijo quién migra la base de producción de ${title}: Publicar espera hasta que lo digas.`,
    waitTitle: "Publicar espera",
    waitWhy: "Lleva cambios a la base y nadie dijo quién migra producción.",
    setIt: "Decir quién migra",
    pickDb: (env: string) => `Elige la base de datos de ${env}`,
    pickDbWhy: (env: string) => `Falta un dato: la base de datos de ${env}. Con ella, Plania sabe quién migra.`,
    options: {
      deploy: { label: "El despliegue", hint: "El servicio que publica la app corre las migraciones antes de recibir tráfico." },
      owner: { label: "Yo, a mano", hint: "Tú corres las migraciones en producción después de publicar." },
      none: { label: "No hay base en producción", hint: "La app publicada no usa una base que migrar." },
    } as Record<ProdMigrations, { label: string; hint: string }>,
    unsetOption: "Sin decir (Publicar espera si lleva migraciones)",
    field: "Quién migra la base de producción",
    // PLA-I82-29 (guided test 4): a project that releases by branch has no production deploy.
    branch: (into: string) => `Este proyecto no se despliega: publicar pone los cambios en ${into} y ahí queda publicado.`,
    branchMigrate: {
      auto: "Las migraciones corren en la base de esta computadora: Plania la respalda y la migra al publicar.",
      manual: "Las migraciones corren donde corras la app: córrelas ahí después de publicar.",
    } as Record<"auto" | "manual", string>,
    // PLA-I92-8: a project whose production environment has a host that deploys it.
    host: (host: string, into: string) => `Se despliega en ${host}: al publicar, ${host} pone lo de ${into} en producción y Plania mira hasta que esté en línea.`,
    // PLA-I92-8 (review): a host Plania cannot read: it never promises to watch it.
    unwatched: (host: string, into: string) => `Se despliega en ${host}, pero Plania no puede ver ese despliegue: publicar pone los cambios en ${into} y ahí lo da por publicado. Mira en ${host} que esté en línea.`,
    deployWaiting: (host: string) => `${host} está desplegando. Plania avisa aquí cuando producción tenga estos cambios.`,
    deployLive: (host: string) => `En producción: ${host} ya sirve estos cambios.`,
    deploySlow: (host: string) => `${host} todavía no muestra estos cambios en producción. Plania lo sigue mirando; lo verás en Despliegue.`,
  },
  en: {
    andMore: (shown: string, more: number) => `${shown} and ${more} more`,
    ships: (names: string[], rest: number) => `Ships ${rest > 0 ? `${names.join(", ")} and ${rest} more` : names.join(" and ")}.`,
    steps: (n: number) => (n === 1 ? "1 step" : `${n} steps`),
    quote: (t: string) => `“${t}”`,
    carries: (n: number, list: string) => `Carries ${n === 1 ? "one change" : `${n} changes`} to the database (${list}).`,
    copy: (title: string) => `On release, Plania backs up ${title}'s test copy on this computer and migrates it.`,
    prod: {
      deploy: "In production, the deploy runs the migrations.",
      owner: "In production you run them after releasing.",
      none: "This project has no production database to migrate.",
    } as Record<ProdMigrations, string>,
    prodUnset: (title: string) => `Nobody said who migrates ${title}'s production database: Release waits until you say.`,
    waitTitle: "Release waits",
    waitWhy: "It carries database changes and nobody said who migrates production.",
    setIt: "Say who migrates",
    pickDb: (env: string) => `Pick ${env}'s database`,
    pickDbWhy: (env: string) => `One thing is missing: ${env}'s database. With it, Plania knows who migrates.`,
    options: {
      deploy: { label: "The deploy", hint: "The service that publishes the app runs the migrations before taking traffic." },
      owner: { label: "Me, by hand", hint: "You run the migrations in production after releasing." },
      none: { label: "No production database", hint: "The released app uses no database to migrate." },
    } as Record<ProdMigrations, { label: string; hint: string }>,
    unsetOption: "Not said (Release waits if it carries migrations)",
    field: "Who migrates the production database",
    branch: (into: string) => `This project does not deploy: releasing puts the changes on ${into}, and that is the release.`,
    branchMigrate: {
      auto: "The migrations run on this computer's database: Plania backs it up and migrates it on release.",
      manual: "The migrations run wherever you run the app: run them there after releasing.",
    },
    host: (host: string, into: string) => `It deploys on ${host}: on release, ${host} puts ${into} in production and Plania watches until it is live.`,
    unwatched: (host: string, into: string) => `It deploys on ${host}, but Plania cannot see that deploy: releasing puts the changes on ${into}, and Plania counts that as released. Check on ${host} that it is live.`,
    deployWaiting: (host: string) => `${host} is deploying. Plania says so here when production has these changes.`,
    deployLive: (host: string) => `In production: ${host} now serves these changes.`,
    deploySlow: (host: string) => `${host} does not show these changes in production yet. Plania keeps watching; you will see it in Deploy.`,
  },
});

export const publicarWords = (language: Language = getLanguage()) => words(PUBLICAR_WORDS, language);

/** PLA-272: what the Publicar sheet lists and counts: the tickets, then every other change that ships with them. The
 * reviewed rows (tickets first) show up to `cap`; changes nobody reviewed in Plania always show, each one marked, and
 * Publicar asks the owner to say he saw them. n is the headline count, the same as the list. */
export function publishRows(
  r: { tickets: { key: string; title: string }[]; extra?: { title: string; reviewed: boolean }[] },
  cap = 4,
  initiatives: PublishInitiative[] = [],
): { n: number; shown: { id: string; title: string; reviewed: boolean; steps?: number }[]; more: number; unreviewed: number } {
  // PLA-I116-2: the tickets of one open initiative are one row, its title and how many of its steps ship («Ver juntos ·
  // 5 pasos»), so the owner reads what he asked for, not a flat list of changes. n still counts every change.
  const groups = publishGroups(r.tickets, initiatives);
  const reviewed = [
    ...groups.initiatives.map((g) => ({ id: g.key, title: g.title, reviewed: true, steps: g.steps })),
    ...groups.loose.map((t) => ({ id: t.key, title: t.title, reviewed: true })),
    ...(r.extra ?? []).filter((x) => x.reviewed).map((x, i) => ({ id: `x${i}`, title: x.title, reviewed: true })),
  ];
  const unseen = (r.extra ?? []).filter((x) => !x.reviewed).map((x, i) => ({ id: `u${i}`, title: x.title, reviewed: false }));
  // n counts changes (every ticket, every other change), not rows: a grouped initiative is one row of several.
  return { n: r.tickets.length + (r.extra ?? []).length, shown: [...reviewed.slice(0, cap), ...unseen], more: Math.max(0, reviewed.length - cap), unreviewed: unseen.length };
}

/** PLA-I116-2: an open initiative as the board serves it (only its title and its steps' keys are read). */
export type PublishInitiative = { key: string; title: string; tickets: { key: string }[] };

/** PLA-I116-2: the release's tickets by the open initiative they belong to, in the release's order; the rest loose. */
export function publishGroups(
  tickets: { key: string; title: string }[],
  initiatives: PublishInitiative[],
): { initiatives: { key: string; title: string; steps: number }[]; loose: { key: string; title: string }[] } {
  const owner = new Map<string, PublishInitiative>();
  for (const i of initiatives) for (const t of i.tickets) owner.set(t.key, i);
  const byIni = new Map<string, { key: string; title: string; steps: number }>();
  const loose: { key: string; title: string }[] = [];
  for (const t of tickets) {
    const i = owner.get(t.key);
    if (!i) {
      loose.push(t);
      continue;
    }
    const g = byIni.get(i.key) ?? { key: i.key, title: i.title, steps: 0 };
    g.steps++;
    byIni.set(i.key, g);
  }
  return { initiatives: [...byIni.values()], loose };
}

/** PLA-I116-2: the Publicar glyph's line: the initiatives it ships by name (two at most), then how many other changes. */
export function publishLine(r: { tickets: { key: string; title: string }[]; extra?: { title: string; reviewed: boolean }[] }, initiatives: PublishInitiative[], language: Language = getLanguage()): string | null {
  const g = publishGroups(r.tickets, initiatives);
  if (!g.initiatives.length) return null;
  const w = words(PUBLICAR_WORDS, language);
  const names = g.initiatives.slice(0, 2).map((x) => w.quote(x.title));
  const rest = g.initiatives.length - names.length + g.loose.length + (r.extra?.length ?? 0);
  return w.ships(names, rest);
}

/** PLA-272: from the release plan itself (Bandeja's Lanzar reads it, not the decision): the changes no ticket above
 * says, reviewed when some Plania task owns them. The same rule as the server's releaseExtra. */
// Review fix (rule 9): the same cleaning as the server's ownerTitle (src/api/company-decisions.ts): no ticket keys in
// front, no PR number at the end.
export const ownerTitle = (title: string): string =>
  title.replace(/^(?:\[?[A-Z][A-Z0-9]*-[A-Z0-9][A-Z0-9-]*\]?[,:\s]+)+/, "").replace(/\s*\(#\d+\)\s*$/, "").trim() || title;
export const releaseExtraOf = (plan: { changes?: { title: string; ticket: string | null; listed: boolean }[] | null }): { title: string; reviewed: boolean }[] =>
  (plan.changes ?? []).filter((c) => !c.listed).map((c) => ({ title: ownerTitle(c.title), reviewed: c.ticket !== null }));

/** The release carries migrations and nobody is named to migrate production: Publicar waits. */
export const prodWaits = (r: { migrations?: string[]; prod_migrations?: ProdMigrations | null } | null | undefined): boolean =>
  !!r?.migrations?.length && !r.prod_migrations;

/** PLA-158 (F-25): where «Decir quién migra» goes and what it says. With Camino's production environment it opens that
 * environment on the field that is missing (the database's service), else the older Ajustes setting. */
export function prodFixLink(r: { prod_fix?: { env: string; name: string; missing: "provider" | null } | null } | null | undefined, language: Language = getLanguage()): { label: string; why: string | null; env: string | null; focus: string | null } {
  const w = words(PUBLICAR_WORDS, language);
  const f = r?.prod_fix;
  if (!f) return { label: w.setIt, why: null, env: null, focus: null };
  if (f.missing === "provider") return { label: w.pickDb(f.name), why: w.pickDbWhy(f.name), env: f.env, focus: envFocus(f.env, "base") };
  return { label: w.setIt, why: null, env: f.env, focus: envFocus(f.env, "cuando") };
}

/** What the sheet says about the database: what the release carries, the local test copy (only when Plania has one),
 * and production, always on its own line of meaning. Never says production is migrated when only the copy is. */
export function migrationLine(files: string[], how: "auto" | "manual" | null, title: string, language: Language = getLanguage(), prod: ProdMigrations | null = null, byBranch = false): string {
  const w = words(PUBLICAR_WORDS, language);
  const list = files.length > 3 ? w.andMore(files.slice(0, 3).join(", "), files.length - 3) : files.join(", ");
  const parts = [w.carries(files.length, list)];
  // PLA-I82-29: no production to speak of: where the migrations run, in plain words.
  if (byBranch) return [...parts, w.branchMigrate[how === "auto" ? "auto" : "manual"]].join(" ");
  if (how === "auto") parts.push(w.copy(title));
  parts.push(prod ? w.prod[prod] : w.prodUnset(title));
  return parts.join(" ");
}

// ---- PLA-I92-8: what the sheet says about the deploy, and the clock while it publishes

const HOST_NAMES: Record<string, string> = { vercel: "Vercel", netlify: "Netlify", render: "Render", railway: "Railway", fly: "Fly.io", cloudflare: "Cloudflare" };
export const hostName = (provider: string): string => HOST_NAMES[provider] ?? provider;

export type DeployHostLike = { provider: string; project?: string | null; url?: string | null };

/** PLA-I92-8: the sheet's deploy sentence, from the server's one rule (src/jobs/deploy-truth.ts: releasesByBranch and
 * deployHostFrom, the same Despliegue reads). A host: it deploys there and Plania watches. By branch: nothing deploys.
 * Neither (an older server, or a release env with no host named): nothing said, never «no se despliega». */
export function deploySentence(
  r: { into: string; by_branch?: boolean; deploy_host?: DeployHostLike | null; deploy_host_unread?: DeployHostLike | null },
  language: Language = getLanguage(),
): { kind: "host" | "branch" | "unwatched"; text: string } | null {
  const w = words(PUBLICAR_WORDS, language);
  // PLA-330: a host Plania reads deploys production even when release_on is «branch» (that only says what Released means).
  if (r.deploy_host) return { kind: "host", text: w.host(hostName(r.deploy_host.provider), r.into) };
  // PLA-I92-8 (review): a host Plania cannot read releases by branch; the sheet says so instead of «no se despliega».
  if (r.by_branch && r.deploy_host_unread) return { kind: "unwatched", text: w.unwatched(hostName(r.deploy_host_unread.provider), r.into) };
  if (r.by_branch) return { kind: "branch", text: w.branch(r.into) };
  return null;
}

/** PLA-330: nothing deploys the project: it releases by branch and Despliegue names no host for production. Only then do
 * the sheet's words say «no se despliega» and leave production's migrations out. */
export const noDeploy = (r: { by_branch?: boolean; deploy_host?: unknown; deploy_host_unread?: unknown } | null | undefined): boolean =>
  !!r?.by_branch && !r.deploy_host && !r.deploy_host_unread;

/** PLA-I92-8: production has the release once the release env runs the merge commit (a short sha on either side). */
export function productionHas(mergeSha: string | null | undefined, envs: { env: string; commit: string | null }[] | null | undefined, env: string): boolean {
  const want = (mergeSha ?? "").toLowerCase();
  const got = (envs ?? []).find((e) => e.env === env)?.commit?.toLowerCase() ?? "";
  return want.length >= 7 && got.length >= 7 && (want.startsWith(got) || got.startsWith(want));
}

/** PLA-I92-8: after publishing: waiting on the host, live, or slow (past `slowMs`, it keeps watching). */
export function deployAfterLine(
  host: DeployHostLike,
  live: boolean,
  waitedMs: number,
  language: Language = getLanguage(),
  slowMs = 15 * 60_000,
): { state: "live" | "waiting" | "slow"; text: string } {
  const w = words(PUBLICAR_WORDS, language);
  const name = hostName(host.provider);
  if (live) return { state: "live", text: w.deployLive(name) };
  return waitedMs > slowMs ? { state: "slow", text: w.deploySlow(name) } : { state: "waiting", text: w.deployWaiting(name) };
}

/** PLA-I92-8: the publish clock, m:ss. A start later than now (the sheet's last tick came before the click) reads 0:00,
 * never «-1:-24». */
export function elapsedClock(ms: number): string {
  const s = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
