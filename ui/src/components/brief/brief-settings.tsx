// PLA-I42-4: the brief settings sheet (spec §8 "Settings sheet", §9). A shadcn Sheet with on/off, run time, fallback
// time, time zone and label, language, owner name, hidden refs (chip input), max items per app, ideas per project,
// ideas on/off, model (blank = default) and one row per project (include, ideas on, letter, order, "Edit persona" →
// a textarea that saves the project's "Idea persona" doc). The read-only Setup check (pnpm brief:doctor without the
// claude dry run) sits at the bottom. Labels follow the page's language (D5).
import { useEffect, useId, useState, type ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CnIcon } from "@/components/corriente/cn-icons";
import { cn } from "@/lib/utils";
import { HEADER_WORDS } from "@/lib/header-words";
import { words } from "@/lib/i18n";
import {
  type BriefLanguage,
  type BriefProjectRow,
  type BriefProjectSetting,
  type BriefSettings,
  type BriefSettingsPatch,
  type BriefSettingsReply,
  useBriefDoctor,
  useBriefPersona,
  useBriefSettings,
  useSaveBriefPersona,
  useSaveBriefSettings,
} from "@/lib/brief";
import { BRIEF_LABELS, type SettingsLabels } from "@/lib/brief-i18n";
import { ApiError } from "@/lib/api";

// ---- The form (pure, for tests)

export type ProjectDraft = { slug: string; name: string; include: boolean; include_ideas: boolean; letter: string; order: string };
export type SettingsDraft = {
  enabled: boolean;
  run_at: string;
  fallback_at: string;
  timezone: string;
  timezone_label: string;
  language: BriefLanguage;
  owner_name: string;
  hidden_refs: string[];
  max_items_per_app: string;
  ideas_per_project: string;
  ideas_enabled: boolean;
  model: string;
  projects: ProjectDraft[];
};

export function draftOf(reply: BriefSettingsReply): SettingsDraft {
  const s = reply.settings;
  return {
    enabled: s.enabled,
    run_at: s.run_at,
    fallback_at: s.fallback_at,
    timezone: s.timezone ?? "",
    timezone_label: s.timezone_label ?? "",
    language: s.language,
    owner_name: s.owner_name ?? "",
    hidden_refs: [...s.hidden_refs],
    max_items_per_app: String(s.max_items_per_app),
    ideas_per_project: String(s.ideas_per_project),
    ideas_enabled: s.ideas_enabled,
    model: s.model ?? "",
    projects: (reply.projects ?? []).map((p) => ({ slug: p.slug, name: p.name, include: p.include, include_ideas: p.include_ideas, letter: p.letter, order: String(p.order) })),
  };
}

const LETTER = /^[A-WYZ]$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const blank = (v: string) => (v.trim() ? v.trim() : null);
const int = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

export type DraftProblem = "run_at" | "fallback_at" | "max_items_per_app" | "ideas_per_project" | `letter:${string}` | `order:${string}`;

/** Fields the server would refuse, so Save can say so before sending. */
export function draftProblems(d: SettingsDraft): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (!HHMM.test(d.run_at)) out.push("run_at");
  if (!HHMM.test(d.fallback_at)) out.push("fallback_at");
  const max = int(d.max_items_per_app);
  if (!(max >= 1 && max <= 20)) out.push("max_items_per_app");
  const per = int(d.ideas_per_project);
  if (!(per >= 1 && per <= 10)) out.push("ideas_per_project");
  for (const p of d.projects) {
    if (!LETTER.test(p.letter)) out.push(`letter:${p.slug}`);
    const o = int(p.order);
    if (!(o >= 0 && o <= 999)) out.push(`order:${p.slug}`);
  }
  return out;
}

/**
 * The PUT body. A project's letter and order are sent only when they were set by hand before or differ from the
 * resolved value, so the automatic letters (key prefix, else title) stay automatic.
 */
export function patchOf(d: SettingsDraft, reply: BriefSettingsReply): BriefSettingsPatch {
  const stored = reply.settings.projects;
  const resolved = new Map((reply.projects ?? []).map((p) => [p.slug, p]));
  const projects: Record<string, BriefProjectSetting> = {};
  for (const p of d.projects) {
    const was = stored[p.slug] ?? {};
    const r: BriefProjectRow | undefined = resolved.get(p.slug);
    const row: BriefProjectSetting = { include: p.include, include_ideas: p.include_ideas };
    if (was.letter || p.letter !== r?.letter) row.letter = p.letter;
    const order = int(p.order);
    if (was.order !== undefined || order !== r?.order) row.order = order;
    projects[p.slug] = row;
  }
  return {
    enabled: d.enabled,
    run_at: d.run_at,
    fallback_at: d.fallback_at,
    timezone: blank(d.timezone),
    timezone_label: blank(d.timezone_label),
    language: d.language,
    owner_name: blank(d.owner_name),
    hidden_refs: d.hidden_refs,
    max_items_per_app: int(d.max_items_per_app),
    ideas_per_project: int(d.ideas_per_project),
    ideas_enabled: d.ideas_enabled,
    model: blank(d.model),
    projects,
  };
}

/** Chips from typed text: split on commas and spaces, trimmed, no repeats, in typed order. */
export function addRefs(current: string[], typed: string): string[] {
  const add = typed.split(/[,\s]+/).map((r) => r.trim()).filter(Boolean);
  return [...new Set([...current, ...add])];
}

// ---- Pieces (the night sheet from the Compañía canvas, BriefAjustes*: a floating card, rows with a hint and a
// control, a mono cap per group, one inset per project, the setup lines as checks and red notices)

const TONES = ["blue", "amber", "violet", "green"] as const;

function Toggle({ checked, onChange, id, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; id?: string; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="cn-bs-toggle"
      data-on={checked || undefined}
      onClick={() => onChange(!checked)}
    >
      <i aria-hidden />
    </button>
  );
}

function Field({ label, hint, htmlFor, children, className }: { label: string; hint?: string; htmlFor?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("cn-bs-field", className)}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <p className="cn-bs-hint">{hint}</p>}
    </div>
  );
}

function SwitchRow({ label, hint, checked, onChange, id }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; id: string }) {
  return (
    <div className="cn-bs-row">
      <div className="cn-bs-row-t">
        <label htmlFor={id}>{label}</label>
        {hint && <p className="cn-bs-hint">{hint}</p>}
      </div>
      <Toggle id={id} checked={checked} onChange={onChange} />
    </div>
  );
}

function Group({ title, children, hint }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="cn-bs-group">
      <h3 className="cn-bs-cap">{title}</h3>
      {hint && <p className="cn-bs-hint">{hint}</p>}
      {children}
    </section>
  );
}

function RefChips({ refs, onChange, t }: { refs: string[]; onChange: (refs: string[]) => void; t: SettingsLabels }) {
  const [typed, setTyped] = useState("");
  const id = useId();
  const add = () => {
    if (!typed.trim()) return;
    onChange(addRefs(refs, typed));
    setTyped("");
  };
  return (
    <Field label={t.hiddenRefs} hint={t.hiddenRefsHint} htmlFor={id}>
      {refs.length > 0 && (
        <ul className="cn-bs-chips" data-brief="hidden-refs">
          {refs.map((r) => (
            <li key={r}>
              {r}
              <button type="button" aria-label={t.removeRef(r)} onClick={() => onChange(refs.filter((x) => x !== r))}>
                <CnIcon name="x" size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="cn-bs-inline">
        <input
          id={id}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          className="cn-bs-input mono"
          autoComplete="off"
        />
        <button type="button" className="cor-btn secondary" onClick={add} disabled={!typed.trim()}>
          {t.addRef}
        </button>
      </div>
    </Field>
  );
}

function PersonaEditor({ slug, name, t }: { slug: string; name: string; t: SettingsLabels }) {
  const persona = useBriefPersona(slug);
  const save = useSaveBriefPersona();
  const [text, setText] = useState<string | null>(null);
  const id = useId();
  const value = text ?? persona.data?.markdown ?? "";
  const stale = save.error instanceof ApiError && save.error.status === 409;
  return (
    <div className="cn-bs-persona" data-brief-persona={slug}>
      <label htmlFor={id}>{t.persona(name)}</label>
      <p className="cn-bs-hint">{t.personaHint}</p>
      {persona.isLoading ? (
        <span className="cn-skel" style={{ width: "100%", height: 112 }} role="status" aria-label={t.loading} />
      ) : (
        <textarea id={id} value={value} onChange={(e) => setText(e.target.value)} rows={5} placeholder={t.personaNone} className="cn-bs-input area" />
      )}
      <div className="cn-bs-inline">
        <button
          type="button"
          className="cor-btn secondary"
          disabled={persona.isLoading || save.isPending || text === null}
          onClick={() =>
            save.mutate(
              { slug, markdown: value, version: persona.data?.version ?? undefined },
              { onSuccess: () => setText(null) },
            )
          }
          data-brief="save-persona"
        >
          {save.isPending ? t.saving : t.savePersona}
        </button>
        <span className="cn-bs-note" role="status" data-tone={save.isError ? "red" : save.isSuccess && text === null ? "green" : undefined}>
          {save.isSuccess && text === null ? t.personaSaved : save.isError ? (stale ? t.personaStale : t.saveFailed) : ""}
        </span>
      </div>
    </div>
  );
}

function ProjectRow({ p, i, onChange, t, bad }: { p: ProjectDraft; i: number; onChange: (p: ProjectDraft) => void; t: SettingsLabels; bad: Set<string> }) {
  const [persona, setPersona] = useState(false);
  const base = useId();
  return (
    <li className="cn-bs-proj" data-brief-project={p.slug} data-off={!p.include || undefined}>
      <div className="cn-bs-proj-top">
        <span className="cn-bs-mark" data-tone={TONES[i % TONES.length]} aria-hidden>
          {p.letter || p.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="cn-bs-proj-n">{p.name}</span>
        <label className="cn-bs-sw">
          {t.inBrief}
          <Toggle checked={p.include} onChange={(v) => onChange({ ...p, include: v, include_ideas: v ? p.include_ideas : false })} label={t.include(p.name)} />
        </label>
      </div>
      <div className="cn-bs-proj-more">
        <label className="cn-bs-sw">
          <Toggle checked={p.include_ideas} disabled={!p.include} onChange={(v) => onChange({ ...p, include_ideas: v })} label={t.includeIdeas(p.name)} />
          {t.ideasOn}
        </label>
        <Field label={t.letter} htmlFor={`${base}-letter`} className="tiny">
          <input
            id={`${base}-letter`}
            value={p.letter}
            maxLength={1}
            onChange={(e) => onChange({ ...p, letter: e.target.value.toUpperCase() })}
            aria-invalid={bad.has(`letter:${p.slug}`) || undefined}
            className="cn-bs-input mono center"
          />
        </Field>
        <Field label={t.order} htmlFor={`${base}-order`} className="tiny">
          <input
            id={`${base}-order`}
            inputMode="numeric"
            value={p.order}
            onChange={(e) => onChange({ ...p, order: e.target.value })}
            aria-invalid={bad.has(`order:${p.slug}`) || undefined}
            className="cn-bs-input mono center"
          />
        </Field>
        <button type="button" className="cor-btn quiet cn-bs-persona-btn" aria-expanded={persona} onClick={() => setPersona((v) => !v)}>
          {persona ? t.hidePersona : t.editPersona}
        </button>
      </div>
      {persona && <PersonaEditor slug={p.slug} name={p.name} t={t} />}
    </li>
  );
}

function SetupCheck({ open, t }: { open: boolean; t: SettingsLabels }) {
  const doctor = useBriefDoctor(open);
  return (
    <section className="cn-bs-group" data-brief="setup">
      <h3 className="cn-bs-cap">{t.setup}</h3>
      <p className="cn-bs-hint">{t.setupHint}</p>
      {doctor.isLoading && <span className="cn-skel" style={{ width: "100%", height: 44 }} role="status" aria-label={t.loading} />}
      {doctor.isError && (
        <p className="cn-bs-notice" data-tone="red" role="status">
          <CnIcon name="warn" size={16} />
          <span>{t.setupFailed}</span>
        </p>
      )}
      {doctor.data && (
        <ul className="cn-bs-setup">
          {doctor.data.lines.map((l, i) =>
            l.ok ? (
              <li key={i} className="cn-bs-ok" data-ok>
                <CnIcon name="check" size={15} aria-label={t.setupOk} />
                <span>{l.text}</span>
              </li>
            ) : (
              <li key={i} className="cn-bs-notice" data-tone="red" data-ok="false">
                <CnIcon name="warn" size={16} aria-label={t.setupBad} />
                <span>{l.text}</span>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

// ---- The sheet

export function BriefSettingsSheet({ open, onOpenChange, language }: { open: boolean; onOpenChange: (open: boolean) => void; language: BriefLanguage }) {
  const t = BRIEF_LABELS[language].s;
  const hw = words(HEADER_WORDS);
  const settings = useBriefSettings();
  const save = useSaveBriefSettings();
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [tried, setTried] = useState(false);
  const ids = useId();

  // A fresh draft each time the sheet opens (or once settings arrive).
  useEffect(() => {
    if (open && settings.data) setDraft(draftOf(settings.data));
    if (!open) {
      setDraft(null);
      setTried(false);
      save.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, !!settings.data]);

  const problems = draft ? draftProblems(draft) : [];
  const bad = new Set<string>(tried ? problems : []);
  const set = <K extends keyof SettingsDraft>(k: K, v: SettingsDraft[K]) => {
    setDraft((d) => (d ? { ...d, [k]: v } : d));
    if (save.isSuccess) save.reset();
  };
  const r = settings.data?.resolved;
  const failed = save.isError || (tried && problems.length > 0);

  const onSave = () => {
    if (!draft || !settings.data) return;
    setTried(true);
    if (problems.length) return;
    save.mutate(patchOf(draft, settings.data), { onSuccess: (reply) => setDraft(draftOf(reply)) });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" showCloseButton={false} className="cor cn cn-bs" data-brief="settings">
        <SheetHeader className="cn-bs-head">
          <div className="cn-bs-head-t">
            <span className="cn-bs-kick">{hw.brief}</span>
            <SheetTitle className="cn-bs-title">{t.title}</SheetTitle>
            <SheetDescription className="cn-bs-desc">{t.description}</SheetDescription>
          </div>
          <button type="button" className="cn-bs-x" aria-label={t.close} onClick={() => onOpenChange(false)}>
            <CnIcon name="x" size={16} />
          </button>
        </SheetHeader>

        <div className="cn-bs-body">
          {!draft ? (
            <div className="cn-bs-load" role="status" aria-busy="true" aria-label={t.loading}>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className="cn-skel" />
              ))}
            </div>
          ) : (
            <>
              <Group title={t.general}>
                <SwitchRow id={`${ids}-on`} label={t.enabled} hint={t.enabledHint} checked={draft.enabled} onChange={(v) => set("enabled", v)} />
                <div className="cn-bs-row">
                  <div className="cn-bs-row-t">
                    <label htmlFor={`${ids}-run`}>{t.runAt}</label>
                  </div>
                  <input id={`${ids}-run`} type="text" inputMode="numeric" maxLength={5} value={draft.run_at} onChange={(e) => set("run_at", e.target.value)} aria-invalid={bad.has("run_at") || undefined} className="cn-bs-input mono time" />
                </div>
                <div className="cn-bs-row">
                  <div className="cn-bs-row-t">
                    <label htmlFor={`${ids}-fallback`}>{t.fallbackAt}</label>
                    <p className="cn-bs-hint">{t.fallbackHint}</p>
                  </div>
                  <input id={`${ids}-fallback`} type="text" inputMode="numeric" maxLength={5} value={draft.fallback_at} onChange={(e) => set("fallback_at", e.target.value)} aria-invalid={bad.has("fallback_at") || undefined} className="cn-bs-input mono time" />
                </div>
                <div className="cn-bs-grid wide">
                  <Field label={t.timezone} hint={r ? t.timezoneHint(r.timezone) : undefined} htmlFor={`${ids}-tz`}>
                    <input id={`${ids}-tz`} value={draft.timezone} placeholder={r?.timezone} onChange={(e) => set("timezone", e.target.value)} className="cn-bs-input mono" autoComplete="off" />
                  </Field>
                  <Field label={t.timezoneLabel} htmlFor={`${ids}-tzl`}>
                    <input id={`${ids}-tzl`} value={draft.timezone_label} placeholder={r?.timezone_label} onChange={(e) => set("timezone_label", e.target.value)} className="cn-bs-input" autoComplete="off" />
                  </Field>
                </div>
                <div className="cn-bs-grid">
                  {/* PLA-I2-10: the brief follows the install's language; the one switch is in Plomería. */}
                  <Field label={t.language} htmlFor={`${ids}-lang`}>
                    <p id={`${ids}-lang`} className="cn-bs-lang" data-brief="language">
                      {t.languages[draft.language]}<span>{t.languageFollows}</span>
                    </p>
                  </Field>
                  <Field label={t.ownerName} htmlFor={`${ids}-owner`}>
                    <input id={`${ids}-owner`} value={draft.owner_name} placeholder={r?.owner_name} onChange={(e) => set("owner_name", e.target.value)} className="cn-bs-input" autoComplete="off" />
                  </Field>
                </div>
              </Group>

              <Group title={t.content}>
                <SwitchRow id={`${ids}-ideas`} label={t.ideasEnabled} checked={draft.ideas_enabled} onChange={(v) => set("ideas_enabled", v)} />
                <div className="cn-bs-grid">
                  <Field label={t.maxItems} htmlFor={`${ids}-max`}>
                    <input id={`${ids}-max`} type="number" min={1} max={20} value={draft.max_items_per_app} onChange={(e) => set("max_items_per_app", e.target.value)} aria-invalid={bad.has("max_items_per_app") || undefined} className="cn-bs-input mono" />
                  </Field>
                  <Field label={t.ideasPerProject} htmlFor={`${ids}-per`}>
                    <input id={`${ids}-per`} type="number" min={1} max={10} value={draft.ideas_per_project} onChange={(e) => set("ideas_per_project", e.target.value)} aria-invalid={bad.has("ideas_per_project") || undefined} className="cn-bs-input mono" />
                  </Field>
                </div>
                <RefChips refs={draft.hidden_refs} onChange={(v) => set("hidden_refs", v)} t={t} />
                <Field label={t.model} hint={t.modelHint} htmlFor={`${ids}-model`}>
                  <input id={`${ids}-model`} value={draft.model} onChange={(e) => set("model", e.target.value)} className="cn-bs-input mono" autoComplete="off" />
                </Field>
              </Group>

              <Group title={t.projects} hint={t.projectsHint}>
                <ul className="cn-bs-projs">
                  {draft.projects.map((p, i) => (
                    <ProjectRow key={p.slug} p={p} i={i} t={t} bad={bad} onChange={(np) => set("projects", draft.projects.map((x, j) => (j === i ? np : x)))} />
                  ))}
                </ul>
              </Group>

              <SetupCheck open={open} t={t} />
            </>
          )}
        </div>

        {failed && (
          <p className="cn-bs-notice" data-tone="red" role="alert">
            <CnIcon name="warn" size={16} />
            <span>{t.saveFailed}</span>
          </p>
        )}

        <div className="cn-bs-foot">
          <button type="button" className="cor-btn primary" onClick={onSave} disabled={!draft || save.isPending} data-brief="save-settings">
            {save.isPending ? t.saving : t.save}
          </button>
          <button type="button" className="cor-btn quiet" onClick={() => onOpenChange(false)}>
            {t.cancel}
          </button>
          <span className="cn-bs-note" role="status" data-brief="settings-status" data-tone={save.isSuccess ? "green" : undefined}>
            {save.isSuccess ? t.saved : ""}
          </span>
        </div>
      </SheetContent>
    </Sheet>
  );
}
