# Sealed runs on the Mac («Trabajo encerrado», PLA-I83-7)

> In this fork the data is in a devva store, not Postgres: migrations, triggers and `NOTIFY` below have the counterparts listed in [devva-fork.md](devva-fork.md).

A sealed run is an agent run that the Mac itself walls in: its shell cannot read Plania's own checkout (where Plania's `.env` keeps Plania's keys), and Claude's own Read and Edit tools are refused
the same paths. It is a per-project setting the owner turns on in Ajustes › Avanzado › «Trabajo encerrado».

The wall is the one measured in PLA-I83-2 (Plania doc «Muro en la Mac: resultados» on that ticket): Claude Code's own
sandbox (Seatbelt on macOS) written into the `--settings` file every run already gets, plus permission deny rules.
Nothing is installed; there are no containers and no Docker.

## The setting

`settings.sealed.runs`, owner-only (an agent's `set_project` is refused):

| Value | What is sealed |
|---|---|
| `off` (default) | Nothing. Every run is byte for byte what it was before this setting existed. |
| `verifiers` | The QA lane's review runs (role `qa`), as **verifiers**. |
| `all` | The QA review runs as verifiers, and every other run of the project's work lane (Taller, PO, Artist…) as **workers**. |

A question from Preguntar and a skill trial are never sealed: they read the owner's checkout or a throwaway copy and
hold no product secret.

## What a sealed run gets

- **Worker and verifier** get the same wall (PLA-I93-5: the hidden scenarios folder a verifier could read went with
  El mundo). The sandbox denies reading Plania's checkout; deny rules refuse `Read`/`Edit` of it (`Read` also covers
  Grep and Glob).
- **Every other Plania place** (PLA-257):
  - What is denied: `~/.config/plania` (GitHub token file, kept test passwords), `~/.plania`, and the folder of every
    other Plania install the Mac records. Those installs are found from the launchd service's `WorkingDirectory` and
    the root in the last-good start record, both the default one and this server's own.
  - Where it is denied: in `denyRead` and in the Read/Edit rules (`planiaPlaces` in src/runner/sealed.ts).
  - Why: a second server on the same Mac, such as a guided test's throwaway, used to wall only its own checkout, so
    its runs could read the first install's `.env`.
  - Never denied: the home folder, a folder that holds it, or one that holds the runner's worktrees folder.
- Both: the live-database deny group (`selfDenyRules`, until now only for runs of Plania itself) and the start check
  that refuses a run whose environment or folder points at the live database.
- Both: no Conexiones (MCP servers run outside the sandbox), never resumed (a session started unsealed must not go on
  sealed with what it read), subscription sign-in only (an API key, Bedrock, Vertex or Foundry is refused before any
  process starts; a `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` is a subscription).
- One `run.sealed` event per run, payload `{run_id, kind}`.

The runner refuses to start a sealed run, before any process, when the run's folder is inside Plania's checkout, or
when run isolation is `bare` (not measured).

### The settings block

`src/runner/sealed.ts` `macWall()` writes it. For a worker of project `tienda` (paths shortened):

```json
{
  "permissions": { "deny": [
    "…every run's rules…", "…live-database rules…",
    "Read(//<plania checkout>/**)", "Edit(//<plania checkout>/**)" ] },
  "sandbox": {
    "enabled": true, "failIfUnavailable": true, "allowUnsandboxedCommands": false,
    "filesystem": {
      "denyRead": ["<plania checkout>", "…every other Plania place…"],
      "allowRead": ["<plania checkout>/src/runner/heavy-shim.mjs"],
      "allowWrite": ["<worktrees>/.plania-heavy/slots", "~/.npm", "~/Library/pnpm", "~/Library/Caches/pnpm", "~/.cache"] },
    "network": {
      "allowLocalBinding": true,
      "allowedDomains": ["github.com", "api.github.com", "codeload.github.com", "registry.npmjs.org"] } }
}
```

- The heavy-work shim (every npm/pnpm/npx/yarn of a Taller run goes through it) is the one file of the checkout the
  run may read; its slots folder and the package caches are writable (npm failed on `~/.npm` without it in A2).
- A run of Plania itself also reads and writes the checkout's `.git`, which its worktrees share.
- `allowLocalBinding` stays on: app copies are reached over TCP on the same Postgres. The sandbox therefore does not
  separate databases; see the password rule below.
- No `excludedCommands`. `gh` does not work inside the sandbox (its login is in the keychain); runs open PRs with the
  `open_pr` MCP tool. Never add `gh` to `excludedCommands`: it would run unsandboxed and could read hidden files.
- A project whose work needs another domain (another registry, a CDN) fails that step with a network error under
  `all`; turn the setting back to `verifiers` or `off` for it until the list grows.

## The scenarios folder (removed)

El mundo kept hidden scenarios in `~/.plania/scenarios/<slug>/`. PLA-I93 removed El mundo; the runner no longer makes
or names that folder, and an old one is left on disk for the owner to delete.

## What the wall does not cover

- **Hooks and MCP servers** run outside the sandbox. Plania's own hooks are trusted code; a project's
  `qa.after_edit` command runs as a hook, so it is not walled.
- **Loopback ports** are reachable (the live Plania HTTP port answers 401 without a token).
- **The macOS keychain** answers `git credential-osxkeychain`. The GitHub credential is not walled
  (`sandbox.credentials` would be a later ticket).
- **Other secrets of the user** (`~/.ssh`, other projects) are not in `denyRead`; the wall is about Plania's keys.
- It rests on measured, not documented, behaviour. **Re-run PLA-I83-2's `r2` and `r4c` after any major Claude Code
  update.**

## The owner's optional password rule for the `plania` database

The sandbox cannot keep a run away from the live `plania` database over TCP. The deny rules refuse the usual commands
by name; the real wall is a password that only Plania's `.env` holds (and that file is inside the denied checkout).
This is done by the owner, never by an agent:

1. Set a password for the role Plania connects as: `psql postgres -c "ALTER ROLE <role> PASSWORD '<new password>'"`.
2. Put it in Plania's `.env` only: `DATABASE_URL=postgres://<role>:<new password>@localhost:5432/plania`.
3. Add these three lines **first** in `pg_hba.conf` (`psql postgres -c 'show hba_file'` says where):

   ```
   local   plania   all                  scram-sha-256
   host    plania   all   127.0.0.1/32   scram-sha-256
   host    plania   all   ::1/128        scram-sha-256
   ```

4. `brew services restart postgresql@14` (or the installed version), then `pnpm server:restart`.

Other databases (the apps' copies, `plania_test_*`) keep their rules. A2 proved that with these lines `psql` and node
`pg` fail without the password, sealed or not.
