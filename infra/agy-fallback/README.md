# KemoKem `agy -p` Subscription Fallback Runner

Runs on your Mac (or any machine with `agy` signed into your existing Antigravity / Google AI subscription) to pick up KemoKem `agent_tasks` when ChatGPT hasn't claimed them in time.

## Safety guarantees

- **No separate subscription or API key:** uses your existing `agy` login.
- **AI credit overages locked OFF:**
  1. Set `"useG1Credits": false` in `~/.gemini/antigravity-cli/settings.json`.
  2. `runner.mjs` refuses to start if `useG1Credits` is `true` globally.
  3. Every `agy -p` call also passes `--settings '{"useG1Credits":false}'`.
- **Quota floor:** checks `agy usage` before claiming each task and skips cleanly when 5-hour or weekly remaining quota drops below the configured threshold (default: `10%` 5-hour, `5%` weekly).
- **Daily cap:** enforces `AGY_MAX_TASKS_PER_DAY` (default `20`).
- **Excludes `RESEARCH`:** tasks requiring paid vidIQ credits are never claimed by this fallback.
- **Disabled by default on CreatorOS:** `/api/v1/ai-gateway/agy-fallback/*` returns `404` unless both `KEMOKEM_AGY_FALLBACK_TOKEN` and `KEMOKEM_AGY_FALLBACK_ORG_ID` are set.

## 1. Configure CreatorOS (`guardobox`)

Generate a 64-char hex bearer secret:

```bash
openssl rand -hex 32
```

Add these environment variables to the `api` service in your CreatorOS `.env` / compose override on `guardobox` and restart/redeploy `api`:

```env
KEMOKEM_AGY_FALLBACK_TOKEN=<64-hex-secret>
KEMOKEM_AGY_FALLBACK_ORG_ID=<your-org-uuid>
KEMOKEM_AGY_FALLBACK_AFTER_SEC=180
```

Existing ChatGPT MCP webhooks, `mcp_agent_subscriptions`, and exclusive mode settings are unchanged.

## 2. Verify on your Mac

```bash
node infra/agy-fallback/runner.mjs --check
```

With the API env configured:

```bash
KEMOKEM_API_URL=https://os.goyalfamily.ca/api/v1 \
KEMOKEM_AGY_FALLBACK_TOKEN=<64-hex-secret> \
node infra/agy-fallback/runner.mjs --check
```

## 3. Run

- **Dry-run (inspect without claiming):**
  ```bash
  node infra/agy-fallback/runner.mjs --dry-run
  ```
- **Single eligible task:**
  ```bash
  node infra/agy-fallback/runner.mjs --once
  ```
- **Specific task UUID immediately (ignoring delay):**
  ```bash
  node infra/agy-fallback/runner.mjs --task <task-uuid>
  ```
- **Continuous polling (recommended over Tailscale):**
  ```bash
  node infra/agy-fallback/runner.mjs
  ```

## Supported task types

- `VIDEO_REVIEW`
- `IMAGE_REVIEW`
- `IMAGE_GENERATION` (via `image-generator` / Nano Banana, uploaded through CreatorOS's existing dedicated upload root + scanner pipeline)
- `PRODUCTION_PLANNING` (including `styleReferenceId` and Telegram `referenceInputId` contact sheets)
- `ASSET_PLANNING`
- `SEO_GENERATION` (including `frameSeconds` and `preparedEvidence`)
- `CONTENT_STRATEGY`
- `SCRIPT_GENERATION`
- `ANALYTICS_REVIEW`
