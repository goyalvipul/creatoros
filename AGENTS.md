# Notes for AI coding agents

New to this repo? Read [docs/AGENT_MEMORY.md](docs/AGENT_MEMORY.md) first. It is the map. Open only the files it names for the task. Read [docs/AGENT_HANDOFF.md](docs/AGENT_HANDOFF.md) when the memory is not enough. Do not walk the repo to rediscover something the memory already states.

Creator OS(Kemokem) is a pnpm monorepo (TypeScript ESM, strict) plus a Go scanner agent. Read [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) for intent, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for structure, [docs/DECISIONS.md](docs/DECISIONS.md) before changing a rule, and [docs/IMPLEMENTATION_PROGRESS.md](docs/IMPLEMENTATION_PROGRESS.md) for the ledger. When you change behavior, commands, or what is deployed, update [docs/AGENT_MEMORY.md](docs/AGENT_MEMORY.md) and [docs/AGENT_HANDOFF.md](docs/AGENT_HANDOFF.md) in the same change.

## Agent Studio development

For Agent Studio UX, read [the approved experience and feature map](docs/AGENT_STUDIO_UX.md). For native agent work, start at [the current Agent Studio handoff](docs/AGENT_HANDOFF.md#current-agent-studio-handoff--2026-11-28). It contains the source map, P0 implementation, pending P1/P2 scope, deployment and release evidence, and quota policy. The [implementation document](docs/AGENT_STUDIO_IMPLEMENTATION.md), [P1 scope](docs/AGENT_STUDIO_P1.md) and [typed task contract](docs/AGENT_TASK_CONTRACT.md) are authoritative detailed references. Preserve migrations 0062–0066, the existing private Site, native task events and human publication approval. Keep PR #27 in draft until actual release gates pass. Use GitHub for application work and reserve Codex for consolidated hosted MCP and inaccessible local operations.

## Non-negotiable rules

1. Indexing never modifies, moves, or deletes original media. Rename, move, and delete happen only after the owner confirms that one file. Deleting a scanned folder also requires that confirmation, and it cannot delete the whole indexed root. The agent runs that one change on the same PC, inside a folder it already indexes.
2. Nothing is sent, posted or paid without owner confirmation.
3. No fake data. Unconfigured integrations report `NOT_CONFIGURED` / `BLOCKED_EXTERNAL` with the next step. Demo data is labelled DEMO and removable.
4. Never publish Postgres or Redis ports beyond loopback. No default password. Secrets go in `.env`, never in code, logs, chat or git.
5. Counts come from their own tables, never from multiplying joins (file instances x publications x deliverables).
6. A file is "missing" only after complete scans plus grace. Offline is not missing.
7. Be honest in reports: say what you ran and what you did not.

## Where things go

- Business logic: `packages/services` (API, worker and tests all call it). Pure rules: `packages/domain`. Schema and migrations: `packages/db`. Connectors: `packages/connectors`.
- HTTP routes: `apps/api/src/routes/*` using `makeRouter` in `apps/api/src/http.ts`; roles VIEWER < EDITOR < OWNER; viewer-private GET paths are listed there. Responses use `{data, meta, error}`.
- Jobs: `apps/worker/src/jobs.ts` and `main.ts`.
- UI: `apps/web/src/app/(app)/*`. Keep 360px usable, keyboard accessible, and show honest states (empty, offline, error).
- Every new API route or behaviour needs a test: integration in `tests/integration/test`, browser flow in `tests/e2e/specs`.

## Commands

```powershell
pnpm check                 # format, lint, typecheck, unit
pnpm test:integration      # real Postgres in Docker
pnpm test:agent            # Go
pnpm test:e2e              # Playwright (desktop + 360px)
docker compose up -d --build
```

## Commit quality

Install the tracked local pre-commit hook once per checkout with `pnpm hooks:install`. It formats and lints fully staged files using the repository's Prettier and ESLint configuration, rejects partial staging, and never stages unrelated files. Use `pnpm quality:staged:fix` explicitly or `pnpm quality:staged` for a read-only staged check. Keep existing lint errors at zero; do not disable rules, skip checks, or reformat unrelated files.

GitHub API commits bypass local hooks. For remote-only edits, build the complete candidate on a separate `quality-preview/` branch, wait for its read-only Code quality workflow (format, lint, hook tests), and fast-forward the existing PR branch only after it passes and the original head is unchanged. Do not merge a failing candidate or weaken the required full CI. The candidate branch is not a second PR. Existing warnings remain visible.

## Windows / PowerShell traps seen here

- Agent shells need `. .\infra\scripts\docker-env.ps1` before `docker` commands. If tests are started with `TEST_DATABASE_URL` set, unset it first so the harness starts its own container.
- PowerShell 5.1 `Set-Content -Encoding UTF8` adds a BOM; write files with the editor tools or `[IO.File]::WriteAllText(path, text, (New-Object Text.UTF8Encoding $false))`.
- `cd` into folders named `(app)` or `[id]` fails in PowerShell; use `-LiteralPath` or the file tools.
- Keep commands simple. Do not chain `git commit` with other inspection.
- Tests that count notifications must not depend on the clock (quiet hours): read the table, not the visible list.
- Run browser tests with `pnpm test:e2e` (its pretest builds the web app against the test API). Running bare `playwright` after `pnpm build` uses a bundle built for another API address and every test fails at sign-in.
- Next.js bakes `rewrites()` at build time, so `API_INTERNAL_URL` must be set when building the web image.
