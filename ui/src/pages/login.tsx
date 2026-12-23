import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { Btn } from "@/components/corriente/parts";
import { Field, Night, PauseIcon, Sheet, SheetHead, Status } from "@/components/entrada/parts";
import { ApiError, api, isUnauthorized } from "@/lib/api";
import { words } from "@/lib/i18n";
import { LOGIN } from "@/lib/login-words";
import { waitText } from "@/lib/primer-arranque";

// The login in the night look (boards Entrar, EntrarError): a wrong password says so under the field, too many tries
// is an amber line over the button, anything else a red line under it. Styles: entrada.css.
export function LoginPage() {
  const w = words(LOGIN);
  const [password, setPassword] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  // PLA-I2-2: no owner yet means the first-start screen, not a password nobody has.
  const firstStart = useQuery({ queryKey: ["first-start"], queryFn: () => api.firstStart(), retry: false });

  const login = useMutation({
    mutationFn: () => api.login(password),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["session"] });
      navigate(from, { replace: true });
    },
  });

  if (firstStart.data?.open) return <Navigate to="/primer-arranque" replace />;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (password) login.mutate();
  }

  const wrong = login.isError && isUnauthorized(login.error);
  const tooMany = login.isError && !wrong && login.error instanceof ApiError && login.error.status === 429;
  const failed = login.isError && !wrong && !tooMany;

  return (
    <Night>
      <Sheet>
        <form onSubmit={submit}>
          <SheetHead title="Plania" lead={w.lead} />
          <Field
            id="password"
            label={w.password}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            problem={wrong ? w.wrong : undefined}
            aria-invalid={login.isError || undefined}
          />
          {tooMany ? (
            <Status tone="amber" icon={<PauseIcon />}>
              {waitText(login.error instanceof ApiError ? login.error.detail.retry_after : undefined)}
            </Status>
          ) : null}
          <Btn type="submit" kind="primary" className="big block" disabled={!password || login.isPending}>
            {login.isPending ? w.submitting : w.submit}
          </Btn>
          {failed ? (
            <p className="en-hint bad" role="alert">
              {w.failed}
            </p>
          ) : null}
        </form>
      </Sheet>
    </Night>
  );
}
