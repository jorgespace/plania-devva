// PLA-I108-4: whose failure a missing photo is, and the delivery check for views the test account cannot open.
//
// A photo pass that could not take a picture used to send the step back to its builder whatever the reason. In a real
// run the copy's test account was not an admin: the step went back, the builder redelivered the same code (11 minutes)
// and the second pass failed the same way. Now only a failure of the code returns the step (the view's route answers
// not-found, a server error or the framework's error page); a selector that is not there, a missing permission, a
// sign-in that did not work or a slow page leave a note on the delivery and the step stays where it is.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { readerOf } from "../store/port.js";
import type { Muestra } from "./muestra.js";
import { accountOf, rolesOf } from "./settings.js";
import { newestFirst } from "./store.js";

/** The page crashed: the framework's error page or a 5xx (RUN_WORDS crash and answered, in both languages). */
/** The account was not let in: sent back to the login, a 401 or 403, or the sign-in itself did not work. */
const DENIED = /pidió entrar otra vez|asked to sign in again|respondió 40[13]\b|answered 40[13]\b|No se pudo entrar|Could not sign in|no tiene una cuenta de prueba|has no test account/;

/** PLA-346: a sign-in that failed for the machine's reasons: the app's own throttle (429), or an account that had
 * signed in on this same copy before (RUN_WORDS tooMany and signedBefore, in both languages). */
const MACHINE_SIGN_IN = /demasiados intentos de entrar|too many sign-in attempts|ya había entrado en esta copia|had signed in on this copy before/;
export const machineSignIn = (error: string | null | undefined): boolean => !!error && MACHINE_SIGN_IN.test(error);

const sameCommit = (a: string, b: string): boolean => {
  const [x, y] = [a.trim().toLowerCase(), b.trim().toLowerCase()];
  return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
};

export const accessDenied = (error: string | null | undefined): boolean => !!error && DENIED.test(error);

export type AccessIssue = { field: string; value: string; user: string; error: string; roles: string[]; hint: string };

/** finish: a view behind the login whose newest look (the builder's own photo of it) was refused to the test account.
 * Caught here, in words the builder can act on, instead of minutes later by the photo pass. null: every such view
 * came out, or nobody looked at it (the look rule says so on its own). */
export async function viewAccessIssue(db: Db, p: Pick<Project, "settings">, taskId: string, muestra: Muestra | null, commit?: string | null): Promise<AccessIssue | null> {
  const s = p.settings?.capture;
  if (!muestra || !s?.session) return null;
  const behind = muestra.vistas.map((v, i) => ({ v, i })).filter(({ v }) => v.session || v.as);
  if (!behind.length) return null;
  const rows = newestFirst(await readerOf(db).find("captureStills", { taskId, side: "mira" }));
  for (const { v, i } of behind) {
    const mine = rows.filter((r) => r.pageKey === v.key || r.path === v.path);
    const last = mine[0];
    if (!last || last.status !== "error") continue;
    // PLA-346: a sign-in the machine failed says nothing about what the account may open.
    if (machineSignIn(last.error)) continue;
    // PLA-346: nor does a later failed look when a good photo of this view exists at the delivered commit, taken with
    // a clean folder (the commit of the failed look itself when the delivery names none).
    const at = commit?.trim() || last.commit;
    if (at && mine.some((r) => r.status === "ok" && !r.dirty && !!r.commit && sameCommit(r.commit, at))) continue;
    // A photo that landed on another page (url kept on an error row) is how an app sends away an account it does not
    // let in; the row's own words say which page.
    if (!accessDenied(last.error) && !last.url) continue;
    const acct = accountOf(s, v.as);
    const roles = rolesOf(s);
    const user = acct?.user ?? s.session.user;
    const error = (last.error ?? "").slice(0, 300);
    return {
      field: `muestra.vistas.${i}`,
      value: v.path,
      user,
      error,
      roles,
      hint:
        `The test account ${user} could not open ${v.path} when you looked at it (${error}). The photo pass signs in the same way and would fail the same way. ` +
        (v.as
          ? `If the screen is right for the role "${v.as}", the account lacks it on the copy: say so in an ask to the owner (settings.capture.session.accounts sets how it is seeded). `
          : roles.length
            ? `If the screen is for another role, give the view as: one of ${roles.map((r) => `"${r}"`).join(", ")}. `
            : `If the screen is for another role (an admin), the project has no second test account yet: ask the owner to add one (settings.capture.session.accounts), or show the change on a screen this account can open. `) +
        "Otherwise fix the route or its permission check. Call look on the view until it comes out, then finish again.",
    };
  }
  return null;
}
