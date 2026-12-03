// PLA-53: what a restart of the Plania server would kill. Runs, QA checks, El Probador's passes and Máquinas test
// runs live in the server process: a restart (every release) cuts them. `pnpm server:restart` reads this first and refuses
// while anything is listed (scripts/restart.ts).
import type { Db } from "../db/client.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { defineWords, say } from "../words.js";

// PLA-I2-10: what a restart would cut, in the install's language; the Spanish is unchanged.
export const IN_FLIGHT_WORDS = defineWords({
  es: {
    run: (slug: string, key: string | null, since: string | null) => `${slug} trabaja${key ? ` en ${key}` : ""}${since ? ` desde ${since}Z` : ""}`,
    qa: (key: string) => `QA corre las pruebas de ${key}`,
    fotos: (key: string) => `El Probador toma las fotos de ${key}`,
    entrega: (key: string) => `${key} se acaba de entregar: sus fotos están por empezar`,
    pruebas: (slug: string) => `Máquinas corre las pruebas de ${slug}`,
    // PLA-I82-17 (guided test 4): what a restart really does. Runs are detached (PLA-I60-3): they keep working and the
    // new server adopts them. QA, El Probador's photos and Máquinas' tests live in the server process and are cut.
    runsSurvive: "Las corridas no se cortan: siguen trabajando durante el reinicio y el servidor nuevo las retoma.",
    othersCut: (n: number) => (n === 1 ? "Lo demás de la lista se corta con el reinicio." : `Lo demás de la lista (${n}) se corta con el reinicio.`),
    refusedRuns: "No se reinició porque hay corridas en curso. Espera a que terminen, o usa --force: siguen y el servidor nuevo las retoma.",
    refusedCut: "No se reinició: un reinicio corta lo que no es una corrida. Espera a que termine, o usa --force.",
  },
  en: {
    run: (slug: string, key: string | null, since: string | null) => `${slug} is working${key ? ` on ${key}` : ""}${since ? ` since ${since}Z` : ""}`,
    qa: (key: string) => `QA is running the tests of ${key}`,
    fotos: (key: string) => `El Probador is taking the stills of ${key}`,
    entrega: (key: string) => `${key} was just delivered: its stills are about to start`,
    pruebas: (slug: string) => `Máquinas is running the tests of ${slug}`,
    runsSurvive: "Runs are not cut: they keep working through the restart and the new server picks them up.",
    othersCut: (n: number) => (n === 1 ? "The rest of the list is cut by the restart." : `The rest of the list (${n}) is cut by the restart.`),
    refusedRuns: "Not restarted because runs are in flight. Wait for them to finish, or use --force: they keep going and the new server picks them up.",
    refusedCut: "Not restarted: a restart cuts what is not a run. Wait for it to finish, or use --force.",
  },
});

export type InFlight = { kind: "run" | "qa" | "fotos" | "entrega" | "pruebas"; text: string };

// A «tomando» older than this has nobody behind it; a delivery this fresh may be about to get its pass.
// PLA-102 (guided test PLA-86, F-21): this was 6 minutes, the same as the sweep's orphan age, but a pass with three
// views at two widths, two copies and the muestra's rows runs longer. A restart at 6.6 minutes read «Nada en curso»
// and cut MIA-I10-3's pass. The sweep can retake early (it checks the pass in memory); a restart must not, so it waits
// longer before calling a pass abandoned.
export const PASS_MS = 20 * 60_000;
const FRESH_MS = 2 * 60_000;

// machine_state keys like 'maquinas:pruebas:%:corriendo'.
const MARK_START = "maquinas:pruebas:";
const MARK_END = ":corriendo";

export async function inFlight(db: Db, now = new Date()): Promise<InFlight[]> {
  const out: InFlight[] = [];
  const w = say(IN_FLIGHT_WORDS);
  const r = readerOf(db);
  for (const run of await r.find("agentRuns", { status: "running" })) {
    const agent = await r.get("agents", { id: run.agentId });
    if (!agent) continue;
    out.push({ kind: "run", text: w.run(agent.slug, run.taskKey, run.startedAt ? run.startedAt.toISOString().slice(11, 16) : null) });
  }

  for (const lane of await r.find("qaLanes", { status: "checking" })) {
    const t = await r.get("tasks", { id: lane.taskId });
    if (t) out.push({ kind: "qa", text: w.qa(t.key) });
  }

  for (const t of await r.find("tasks", { status: "In review", muestra: notNull() })) {
    const p = await r.get("projects", { id: t.projectId });
    if (!p || !p.settings.capture) continue;
    const s = t.probador;
    if (s?.state === "tomando" && now.getTime() - Date.parse(s.at) < PASS_MS) out.push({ kind: "fotos", text: w.fotos(t.key) });
    else if (!s && now.getTime() - (t.statusChangedAt ?? t.createdAt).getTime() < FRESH_MS) out.push({ kind: "entrega", text: w.entrega(t.key) });
  }

  const marks = (await r.find("machineState")).filter((m) => m.key.length >= MARK_START.length + MARK_END.length && m.key.startsWith(MARK_START) && m.key.endsWith(MARK_END));
  for (const m of marks) {
    const pid = Number((m.value as { server_pid?: number }).server_pid);
    if (Number.isInteger(pid) && pid > 1 && alive(pid)) out.push({ kind: "pruebas", text: w.pruebas(m.key.split(":")[2] ?? "") });
  }
  return out;
}

/** PLA-I82-17: the lines `pnpm server:restart` prints about what is in flight, true to what a restart does: runs
 *  survive it (they are detached and adopted), the rest is cut. `refused` is the last line when it does not restart. */
export function restartSays(found: Pick<InFlight, "kind">[]): { notes: string[]; refused: string } {
  const w = say(IN_FLIGHT_WORDS);
  const runs = found.filter((f) => f.kind === "run").length;
  const rest = found.length - runs;
  const notes = [...(runs ? [w.runsSurvive] : []), ...(rest ? [w.othersCut(rest)] : [])];
  return { notes, refused: rest ? w.refusedCut : w.refusedRuns };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
