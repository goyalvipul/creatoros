# Parallel Kemokem Ribbon UX App

This lets you run the new **Kemokem Ribbon UX** (`Create` cyan · `Produce` violet · `Publish` magenta · `Grow` orange) **side by side on live `guardobox` data without merging to `main`** — sharing the exact same `api`, Postgres database, Redis, auth, Creative Studio, and unbuffered video streams (`/api/v1/files/{id}/stream`) **without modifying or restarting your production `web` or `caddy` containers**.

## 1. Deploy directly from the branch (no merge to `main` needed)

On `guardobox`, create a separate git worktree so `/home/vipul/workspace/creatoros` stays cleanly on `main`:

```bash
cd /home/vipul/workspace/creatoros
git fetch origin feat/kemokem-ribbon-parallel-ux
git worktree add ../creatoros-ribbon origin/feat/kemokem-ribbon-parallel-ux
cd /home/vipul/workspace/creatoros-ribbon
docker compose -f docker-compose.ribbon.yml up -d --build
```

Verify health:

```bash
docker compose -f docker-compose.ribbon.yml ps
curl -sf http://127.0.0.1:8088/healthz
```

`docker-compose.ribbon.yml` runs under its own Compose project name (`creatoros-ribbon`) and attaches directly to the existing external `creatoros_default` network (`api:4000`).

## 2. Expose safely over HTTPS with Tailscale Serve (separate port!)

Because `guardobox` already serves live Kemokem on `:8443` (`http://127.0.0.1:8080`), expose Ribbon on **`:8444`**:

```bash
sudo tailscale serve --bg --https=8444 http://127.0.0.1:8088
tailscale serve status
```

Open both side by side:

- **Live (`main`):** `https://gaurdo-box.tail4c4d02.ts.net:8443`
- **Ribbon UX (branch):** `https://gaurdo-box.tail4c4d02.ts.net:8444`

The **`Ribbon Preview`** pill in the top header confirms which app you're viewing. Any real edit (projects, tasks, publishing, Creative Studio renders) writes to the same live database.

## 3. Tear down cleanly (any time)

```bash
sudo tailscale serve --https=8444 off
cd /home/vipul/workspace/creatoros-ribbon
docker compose -f docker-compose.ribbon.yml down
cd /home/vipul/workspace/creatoros
git worktree remove ../creatoros-ribbon
```

## 4. Merge & promote later (only when you approve every screen)

Once you've validated everything side by side and want Ribbon to replace `v5` as the main app:

1. Merge PR #125 into `main`.
2. In `docker-compose.yml` under `services.web.build.args`, set:
   ```yaml
   NEXT_PUBLIC_CREATOROS_UX_V5: '0'
   NEXT_PUBLIC_CREATOROS_UX_RIBBON: '1'
   ```
3. Rebuild `web` (`docker compose up -d --build web`) and remove the temporary `creatoros-ribbon` worktree and `:8444` Tailscale mapping.
