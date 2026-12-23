import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { Btn } from "@/components/corriente/parts";
import { BackIcon, ChevronDownIcon, Field, Mark, Night, PauseIcon, Sheet, SheetHead, WarnIcon } from "@/components/entrada/parts";
import { ApiError, api } from "@/lib/api";
import { FIRST_START, browserTimeZone, codeFromHash, formProblem, initialForm, problemInOptions, refusalText, showCodeField, type FirstStartForm, type FirstStartState } from "@/lib/primer-arranque";
import { LANGUAGES, LANGUAGE_NAMES, adoptLanguage, getLanguage, words, type Language } from "@/lib/i18n";
import { LANGUAGE_WORDS } from "@/lib/language-words";
import { FaltaPage } from "@/pages/falta";

// PLA-I2-2: the first-start screen. Shown only while Plania has no owner (GET /api/first-start); once it is done,
// the owner is signed in and lands on the company, paused. Words in lib/primer-arranque.ts.
// F4, F5 (first-install audit): the code comes in the address fragment from the install, and the form shows only the
// language, the name and the password; the time zone and the two folders wait under «Más opciones».
// Night look (boards PrimerArranque, PrimerArranqueOpciones, PrimerArranqueCerrado): a problem shows under its own
// field; one that belongs to no field shows over the button. Styles: entrada.css.

/** PLA-I2-10: the language comes first; choosing one reloads the screen in it (the form is still empty then). */
function LanguageChoice() {
  const w = words(LANGUAGE_WORDS);
  const choose = (l: Language) => {
    if (l !== getLanguage() && adoptLanguage(l)) window.location.reload();
  };
  return (
    <div className="en-field">
      <div className="en-choice" role="group" aria-labelledby="language-label" aria-describedby="language-note">
        <span id="language-label" className="en-kicker">
          {w.firstStart}
        </span>
        {LANGUAGES.map((l) => (
          <Btn key={l} aria-pressed={l === getLanguage()} onClick={() => choose(l)} lang={l}>
            {LANGUAGE_NAMES[l]}
          </Btn>
        ))}
      </div>
      <p id="language-note" className="en-hint">
        {w.firstStartHint}
      </p>
    </div>
  );
}

export function PrimerArranquePage() {
  const state = useQuery({ queryKey: ["first-start"], queryFn: () => api.firstStart() });
  // F4: the install opens this page with #code=<code>. Read once, then taken out of the address bar (and history).
  const [hashCode] = useState(() => codeFromHash(window.location.hash));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);

  if (state.isPending) {
    return (
      <Night>
        <Sheet size="wide" aria-busy="true">
          <Mark />
          <div className="en-wait" style={{ height: 34 }} />
          <div className="en-wait" style={{ height: 44 }} />
          <div className="en-wait" style={{ height: 44 }} />
          <div className="en-wait" style={{ height: 44 }} />
          <div className="en-wait" style={{ height: 48 }} />
        </Sheet>
      </Night>
    );
  }
  if (state.data && !state.data.open) return <Navigate to="/login" replace />;
  // Only this machine can finish the first start: from elsewhere the sheet says so, and nothing else.
  if (state.data && !state.data.loopback) {
    const WORDS = words(FIRST_START);
    return (
      <Night>
        <Sheet size="mid">
          <SheetHead title={WORDS.title} lead={WORDS.notLoopback} />
        </Sheet>
      </Night>
    );
  }
  return <FirstStartCard state={state.data} hashCode={hashCode} />;
}

type FieldKey = keyof FirstStartForm;
type Problem = { text: string; field: FieldKey | null; wait?: boolean };

/** Which field a problem belongs to, so it shows under that field; null shows it over the button. */
function problemField(text: string, form: FirstStartForm, refusedField?: unknown): FieldKey | null {
  const w = words(FIRST_START);
  if (text === w.noCode || text === w.badCode) return "code";
  if (text === w.noName) return "name";
  if (text === w.shortPassword) return "password";
  if (text === w.differentPasswords) return "repeat";
  if (text === w.noTimeZone || text === w.badTimeZone) return "time_zone";
  if (text === w.noFolders || text === w.badFolder) {
    if (refusedField === "projects_root" || refusedField === "worktrees_root") return refusedField;
    return form.projects_root.trim() ? "worktrees_root" : "projects_root";
  }
  return null;
}

function FirstStartCard({ state, hashCode }: { state: FirstStartState | undefined; hashCode: string | null }) {
  const WORDS = words(FIRST_START);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // F5: the folders come from the server, written the way this machine writes them.
  const [offered] = useState(() => initialForm(state, browserTimeZone(), hashCode ?? ""));
  const [form, setForm] = useState<FirstStartForm>(offered);
  const [shown, setShown] = useState<Problem | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [options, setOptions] = useState(false);
  const set = (k: FieldKey) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // A folder left as offered is not sent: the server's default (or a variable set by hand) applies.
  const folder = (k: "projects_root" | "worktrees_root") => (form[k].trim() === offered[k] ? undefined : form[k]);

  const finish = useMutation({
    mutationFn: () => api.finishFirstStart({ code: form.code, name: form.name, password: form.password, time_zone: form.time_zone, projects_root: folder("projects_root"), worktrees_root: folder("worktrees_root"), language: getLanguage() }),
    // Removed, not invalidated: a refetched `open: false` would send this page to /login before navigate runs,
    // and the old UNAUTHORIZED session would do the same on the company page.
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["first-start"] });
      queryClient.removeQueries({ queryKey: ["session"] });
      navigate("/", { replace: true });
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : "";
      setRefused(code);
      if (e instanceof ApiError && problemInOptions(form, e.detail?.field)) setOptions(true);
      const text = e instanceof ApiError ? refusalText(e.code, e.detail) : refusalText("");
      setShown({ text, field: problemField(text, form, e instanceof ApiError ? e.detail?.field : undefined), wait: code === "TOO_MANY_TRIES" });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = formProblem(form);
    setShown(problem ? { text: problem, field: problemField(problem, form) } : null);
    if (problem && problemInOptions(form)) setOptions(true);
    if (!problem) finish.mutate();
  }

  const codeField = showCodeField(!!hashCode, refused);
  // A problem shows under its field; a field hidden (the code that came in the address) shows it over the button.
  const at = (k: FieldKey) => (shown && shown.field === k ? shown.text : undefined);
  const loose = shown && (shown.field === null || (shown.field === "code" && !codeField)) ? shown : null;
  return (
    <Night>
      <Sheet size="wide">
        <form onSubmit={submit} noValidate>
          <SheetHead title={WORDS.title} lead={WORDS.lead} />
          <LanguageChoice />
          {codeField ? <Field id="code" label={WORDS.code} hint={WORDS.codeHint} problem={at("code")} mono autoComplete="one-time-code" autoFocus value={form.code} onChange={set("code")} /> : null}
          <Field id="name" label={WORDS.name} hint={WORDS.nameHint} problem={at("name")} autoComplete="name" autoFocus={!codeField} value={form.name} onChange={set("name")} />
          <div className="en-pair">
            <Field id="password" label={WORDS.password} hint={WORDS.passwordHint} problem={at("password")} type="password" autoComplete="new-password" value={form.password} onChange={set("password")} />
            <Field id="repeat" label={WORDS.repeat} problem={at("repeat")} type="password" autoComplete="new-password" value={form.repeat} onChange={set("repeat")} />
          </div>
          <div className="en-inset en-note">
            <span className="ic">
              <WarnIcon size={16} />
            </span>
            <span className="tx">{WORDS.machine}</span>
            <Link to="/primer-arranque/falta">{WORDS.machineLink}</Link>
          </div>
          <details className="en-more" open={options} onToggle={(e) => setOptions(e.currentTarget.open)} data-mas-opciones>
            <summary className="en-textbtn">
              <b>{WORDS.moreOptions}</b>
              {options ? null : <ChevronDownIcon />}
              <span className="en-more-hint">{WORDS.moreOptionsHint}</span>
            </summary>
            <div className="en-more-body">
              <Field id="time_zone" label={WORDS.timeZone} hint={WORDS.timeZoneHint} problem={at("time_zone")} value={form.time_zone} onChange={set("time_zone")} />
              <Field id="projects_root" label={WORDS.projectsRoot} hint={WORDS.projectsRootHint} problem={at("projects_root")} mono value={form.projects_root} onChange={set("projects_root")} spellCheck={false} />
              <Field id="worktrees_root" label={WORDS.worktreesRoot} hint={WORDS.worktreesRootHint} problem={at("worktrees_root")} mono value={form.worktrees_root} onChange={set("worktrees_root")} spellCheck={false} />
            </div>
          </details>
          <p className="en-hint">{WORDS.paused}</p>
          {loose && loose.wait ? (
            <div role="status" className="en-status amber">
              <span className="ic">
                <PauseIcon />
              </span>
              <span className="tx">{loose.text}</span>
            </div>
          ) : loose ? (
            <p className="en-hint bad" role="alert">
              {loose.text}
            </p>
          ) : shown ? (
            // The field says what is wrong; this line asks to look again, as the board does.
            <p className="en-hint bad" role="alert">
              {WORDS.checkData}
            </p>
          ) : null}
          <Btn type="submit" kind="primary" className="big block" disabled={finish.isPending}>
            {finish.isPending ? WORDS.submitting : WORDS.submit}
          </Btn>
        </form>
      </Sheet>
    </Night>
  );
}

/** The machine check before there is a session, with the way back to the form. */
export function PrimerArranqueFaltaPage() {
  const WORDS = words(FIRST_START);
  return (
    <div className="en en-night">
      <div className="en-page alone">
        <Link to="/primer-arranque" className="en-back">
          <BackIcon />
          {WORDS.back}
        </Link>
        <FaltaPage firstStart />
      </div>
    </div>
  );
}
