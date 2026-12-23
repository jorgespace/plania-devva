import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Btn } from "@/components/corriente/parts";
import { api } from "@/lib/api";
import { words } from "@/lib/i18n";
import { TOKENS } from "@/lib/tokens-words";
import { localTime } from "@/lib/time";
import { cn } from "@/lib/utils";

// Per-agent tokens: issued here, shown once, revoked here. Each one names the agent and machine it
// belongs to and what it may do (read, write, ops: env and sequences).
// Night look (boards Tokens, TokensNuevo, TokensVacio): the form in one glass card with the scopes as pills; a new
// token takes the form's place, in an amber card, until «Listo». Styles in maquina-night.css, under .mqn.

const SCOPES = ["read", "write", "ops"] as const;

// A token's mark, as the board draws it: a small ring with four ticks.
const KeyMark = ({ size = 17 }: { size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
  </svg>
);

export function TokensPage() {
  const w = words(TOKENS);
  const queryClient = useQueryClient();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const [name, setName] = useState("");
  const [agent, setAgent] = useState("");
  const [machine, setMachine] = useState("");
  const [scopes, setScopes] = useState<Set<string>>(new Set(["read", "write"]));
  const [secret, setSecret] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api.createToken({ name: name.trim(), agent: agent.trim(), machine: machine.trim() || undefined, scopes: [...scopes] }),
    onSuccess: (out) => {
      setSecret(out.secret);
      setName("");
      setAgent("");
      setMachine("");
      void queryClient.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: () => toast.error(w.createFailed),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeToken(id, "revocado en pantalla"),
    onSuccess: () => {
      toast(w.revoked);
      void queryClient.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: () => toast.error(w.revokeFailed),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && agent.trim() && scopes.size) create.mutate();
  }

  return (
    <div className="mqn mqn-page nv-page">
      <header className="mqn-head">
        <div>
          <span className="mqn-cap">{w.kicker}</span>
          <h1 className="mqn-title">{w.title}</h1>
          <p className="mqn-lead">{w.lead}</p>
        </div>
      </header>

      {secret ? (
        <div className="mqn-card mqn-tk-new" role="status">
          <span className="kind">{w.copyNow}</span>
          <div className="mqn-inset mqn-tk-secret">
            <code>{secret}</code>
            <Btn kind="secondary" small onClick={() => void navigator.clipboard.writeText(secret).then(() => toast(w.copied))}>
              <CopyIcon aria-hidden /> {w.copy}
            </Btn>
          </div>
          <Btn kind="primary" onClick={() => setSecret(null)}>
            {w.done}
          </Btn>
        </div>
      ) : (
        <form onSubmit={submit} className="mqn-card mqn-tk-form">
          <div className="mqn-field">
            <label htmlFor="tk-name">{w.name}</label>
            <input id="tk-name" className="mqn-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="mac-claude" />
          </div>
          <div className="mqn-field">
            <label htmlFor="tk-agent">{w.agent}</label>
            <input id="tk-agent" className="mqn-input" value={agent} onChange={(e) => setAgent(e.target.value)} placeholder="Claude Code" />
          </div>
          <div className="mqn-field">
            <label htmlFor="tk-machine">{w.machine}</label>
            <input id="tk-machine" className="mqn-input" value={machine} onChange={(e) => setMachine(e.target.value)} placeholder="laptop" />
          </div>
          <div className="mqn-tk-scopes">
            {SCOPES.map((s) => (
              <label key={s} className="mqn-pill" title={s}>
                <input
                  type="checkbox"
                  checked={scopes.has(s)}
                  onChange={() =>
                    setScopes((prev) => {
                      const next = new Set(prev);
                      if (next.has(s)) next.delete(s);
                      else next.add(s);
                      return next;
                    })
                  }
                />
                {w.scope[s]}
              </label>
            ))}
          </div>
          <Btn kind="primary" className="tall" type="submit" disabled={!name.trim() || !agent.trim() || !scopes.size || create.isPending}>
            {w.create}
          </Btn>
        </form>
      )}

      {tokens.isPending ? (
        <div className="mqn-card" style={{ padding: "2px 20px" }} role="status" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="mqn-tk-row">
              <span className="mqn-skel" style={{ width: 17, height: 17 }} />
              <span className="mqn-skel" style={{ flex: 1, height: 18 }} />
            </div>
          ))}
        </div>
      ) : tokens.isError ? (
        <p className="mqn-notice red" role="alert">
          <TriangleAlertIcon aria-hidden />
          <span>{w.loadFailed}</span>
        </p>
      ) : tokens.data.length === 0 ? (
        <div className="mqn-state" style={{ padding: "40px 0" }}>
          <i aria-hidden>
            <KeyMark size={24} />
          </i>
          {/* The words are one string: its first sentence is the title. */}
          {(() => {
            const m = /^(.+?[.!?])\s+(.+)$/.exec(w.none);
            return m ? (
              <>
                <h2>{m[1]}</h2>
                <p>{m[2]}</p>
              </>
            ) : (
              <h2>{w.none}</h2>
            );
          })()}
        </div>
      ) : (
        <div className="mqn-card mqn-list" style={{ padding: "2px 20px" }}>
          {tokens.data.map((t) => (
            <div key={t.id} className={cn("mqn-tk-row", t.revoked_at && "revoked")}>
              <KeyMark />
              <div className="mqn-col mqn-grow" style={{ gap: 1 }}>
                <b>{t.name}</b>
                <span className="sub">
                  {t.agent}
                  {t.machine ? ` · ${t.machine}` : ""} · <span className="mqn-mono" style={{ fontSize: 11.5 }}>{t.prefix}…</span>
                </span>
              </div>
              <span className="mqn-row" style={{ gap: 4 }}>
                {t.scopes.map((s) => (
                  <span key={s} className="mqn-chip" title={s}>
                    {w.scope[s] ?? s}
                  </span>
                ))}
              </span>
              <span className={cn("mqn-mono used", t.revoked_at && "revoked-at")}>{t.revoked_at ? w.revokedAt(localTime(t.revoked_at)) : t.last_used_at ? w.used(localTime(t.last_used_at)) : w.unused}</span>
              {t.revoked_at ? (
                <span className="spacer" />
              ) : (
                <Btn kind="danger" small disabled={revoke.isPending} onClick={() => revoke.mutate(t.id)}>
                  {w.revoke}
                </Btn>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
