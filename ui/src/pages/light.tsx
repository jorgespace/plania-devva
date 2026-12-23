import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, PauseIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Btn } from "@/components/corriente/parts";
import { api, ApiError } from "@/lib/api";
import { words } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LIGHT_PAGE_WORDS, lightLine, lightTestLine, newLightKey, type LightConfigError, type LightSettingsView } from "@/lib/plania-light";

// Plania Light: connect this Plania to the owner's own Light (src/light/settings.ts). The address and a shared key;
// the key can be made here and is shown only until it is saved. Changing needs a browser on this machine and no
// settings in .env; anyone signed in sees the status and can test the connection.
// Night look (boards Light, LightConectado, LightFallas): the status in a card with its light, the form in another with
// «Probar conexión» and «Desconectar» beside the white save. Styles in maquina-night.css, under .mqn.

export function LightPage() {
  const w = words(LIGHT_PAGE_WORDS);
  const queryClient = useQueryClient();
  const light = useQuery({ queryKey: ["light"], queryFn: api.light });
  const [url, setUrl] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [made, setMade] = useState(false);
  const [problem, setProblem] = useState<{ text: string; code: LightConfigError | null } | null>(null);
  const [tested, setTested] = useState<{ text: string; ok: boolean } | null>(null);

  const settled = (view: LightSettingsView) => {
    queryClient.setQueryData(["light"], view);
    void queryClient.invalidateQueries({ queryKey: ["limits"] });
  };
  const save = useMutation({
    mutationFn: (input: { url: string; secret?: string }) => api.saveLight(input),
    onSuccess: (view) => {
      settled(view);
      setUrl(null);
      setSecret("");
      setMade(false);
      setProblem(null);
      setTested(null);
      toast(view.hosted ? w.saved : w.savedNotHosted);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "LIGHT_SETTINGS_INVALID") {
        const code = e.detail.code as LightConfigError;
        setProblem({ text: w.invalid[code] ?? w.saveFailed, code: w.invalid[code] ? code : null });
      }
      else toast.error(w.saveFailed);
    },
  });
  const clear = useMutation({
    mutationFn: api.clearLight,
    onSuccess: (view) => {
      settled(view);
      setUrl(null);
      setSecret("");
      setMade(false);
      setTested(null);
      toast(w.disconnected);
    },
    onError: () => toast.error(w.saveFailed),
  });
  const test = useMutation({
    mutationFn: api.testLight,
    onSuccess: (r) => {
      setTested({ text: lightTestLine(r), ok: r.result === "OK" });
      void queryClient.invalidateQueries({ queryKey: ["light"] });
    },
    onError: () => toast.error(w.testFailed),
  });

  const view = light.data;
  const address = url ?? view?.url ?? "";
  const canSave = !!view?.can_change && !!address.trim() && (!!secret.trim() || view.secret_set) && !save.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    save.mutate({ url: address.trim(), ...(secret.trim() ? { secret: secret.trim() } : {}) });
  }

  function makeKey() {
    setSecret(newLightKey());
    setMade(true);
    setProblem(null);
  }

  // Nothing set: the page says so itself (the shared line would point at this very page).
  const status = view?.source ? lightLine(view.status) : null;
  const st = view?.status ?? null;
  // Held back by the secrets check and the last send also failed: the board gives each its own red card.
  const alsoFailed = view?.source && st && !st.config_error && st.on && st.blocked.length && st.error ? lightLine({ ...st, blocked: [] }) : null;
  // The status card's light: grey when nothing goes out, red when it is set wrong or the last send failed, green on.
  const tone = !st || !view?.source ? "" : st.config_error || st.blocked.length || st.error ? "red" : st.on ? "green" : "";
  // A save the server refused names the field it is about: the address, or the key.
  const badUrl = problem?.code === "NOT_URL" || problem?.code === "NOT_HTTPS";
  const badSecret = problem?.code === "SHORT_SECRET" || problem?.code === "REUSED_SECRET";

  return (
    <div className="mqn mqn-page nv-page" style={{ maxWidth: 1200 }}>
      <header className="mqn-head">
        <div>
          <span className="mqn-cap">{w.kicker}</span>
          <h1 className="mqn-title">{w.title}</h1>
          <p className="mqn-lead">{w.lead}</p>
        </div>
      </header>

      {light.isPending ? (
        <div className="mqn-col" style={{ gap: 18 }} role="status" aria-busy="true">
          <span className="mqn-skel" style={{ height: 56, borderRadius: 18 }} />
          <span className="mqn-skel" style={{ height: 260, borderRadius: 18 }} />
        </div>
      ) : light.isError || !view ? (
        <p className="mqn-notice red" role="alert">
          <TriangleAlertIcon aria-hidden />
          <span>{w.saveFailed}</span>
        </p>
      ) : (
        <>
          <section className={cn("mqn-card mqn-lg-status", tone === "red" && "red")} data-light="status" aria-label={w.status}>
            <span className="mqn-cap">{w.status}</span>
            <span className={cn("mqn-dot", tone)} aria-hidden />
            <span>{status ?? w.none}</span>
          </section>
          {alsoFailed && (
            <section className="mqn-card mqn-lg-status red" aria-label={w.status}>
              <span className="mqn-cap">{w.status}</span>
              <span className="mqn-dot red" aria-hidden />
              <span>{alsoFailed}</span>
            </section>
          )}

          {view.why_not === "ENV" && (
            <p className="mqn-notice">
              <PauseIcon aria-hidden />
              <span>{w.envNote}</span>
            </p>
          )}

          <form onSubmit={submit} className="mqn-card mqn-lg-form">
            <div className="mqn-field">
              <label htmlFor="light-url">{w.address}</label>
              <input
                id="light-url"
                className="mqn-input mono"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={address}
                disabled={!view.can_change}
                aria-invalid={badUrl || undefined}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setProblem(null);
                }}
                placeholder="https://mi-light.vercel.app"
              />
              <p className={cn("mqn-note", badUrl && "bad")}>{badUrl ? problem.text : w.addressHint}</p>
            </div>

            {view.can_change && (
              <div className="mqn-lg-key">
                <div className="mqn-field">
                  <label htmlFor="light-secret">{w.secret}</label>
                  <input
                    id="light-secret"
                    className="mqn-input mono"
                    autoComplete="off"
                    spellCheck={false}
                    value={secret}
                    aria-invalid={badSecret || undefined}
                    onChange={(e) => {
                      setSecret(e.target.value);
                      setMade(false);
                      setProblem(null);
                    }}
                    placeholder={view.secret_set ? "••••••••" : ""}
                  />
                  <p className={cn("mqn-note", badSecret && "bad")}>{badSecret ? problem.text : view.secret_set ? w.secretSaved : w.secretHint}</p>
                </div>
                <Btn kind="secondary" className="tall" onClick={makeKey}>
                  {w.generate}
                </Btn>
                {made && secret && (
                  <Btn kind="secondary" className="tall" onClick={() => void navigator.clipboard.writeText(secret).then(() => toast(w.copied))}>
                    {w.copy}
                  </Btn>
                )}
              </div>
            )}

            {made && secret && (
              <p className="mqn-notice">
                <PauseIcon aria-hidden />
                <span>{w.copyFirst}</span>
              </p>
            )}

            {problem && !badUrl && !badSecret && (
              <p className="mqn-notice red" role="alert">
                <TriangleAlertIcon aria-hidden />
                <span>{problem.text}</span>
              </p>
            )}

            {tested &&
              (tested.ok ? (
                <p className="mqn-ok" role="status">
                  <CheckIcon aria-hidden />
                  {tested.text}
                </p>
              ) : (
                <p className="mqn-notice red" role="status">
                  <TriangleAlertIcon aria-hidden />
                  <span>{tested.text}</span>
                </p>
              ))}

            {(view.can_change || view.source) && (
              <div className="mqn-row wrap" style={{ gap: 8 }}>
                {view.can_change && (
                  <Btn kind="primary" type="submit" disabled={!canSave}>
                    {w.save}
                  </Btn>
                )}
                {view.source && (
                  <Btn kind="secondary" disabled={test.isPending} onClick={() => test.mutate()}>
                    {w.test}
                  </Btn>
                )}
                {view.can_change && view.source === "screen" && (
                  <Btn kind="danger" disabled={clear.isPending} onClick={() => clear.mutate()}>
                    {w.disconnect}
                  </Btn>
                )}
              </div>
            )}
          </form>

          {view.why_not === "NOT_LOOPBACK" && (
            <p className="mqn-notice">
              <PauseIcon aria-hidden />
              <span>{w.notLoopback}</span>
            </p>
          )}
        </>
      )}
    </div>
  );
}
