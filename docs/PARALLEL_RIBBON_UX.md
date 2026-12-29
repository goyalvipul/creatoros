# Parallel Kemokem Ribbon UX App

This lets you run the new **Kemokem Ribbon UX** (`Create` cyan · `Produce` violet · `Publish` magenta · `Grow` orange) **side by side on live `guardobox` data** — sharing the exact same `api`, Postgres database, Redis, auth, Creative Studio, and unbuffered video streams (`/api/v1/files/{id}/stream`) **without modifying or restarting your production `web` or `caddy` containers**.

## How it works

Two opt-in services live under the Compose profile `ribbon`:

- `web-ribbon` — built from the exact same `apps/web` source with `NEXT_PUBLIC_CREATOROS_UX_RIBBON=1` (zero code duplication, zero schema changes).
- `caddy-ribbon` — lightweight proxy bound to `127.0.0.1:${RIBBON_HTTP_PORT:-8088}` using `infra/docker/Caddyfile.ribbon` so `/api/*` hits the live `api:4000` and everything else hits `web-ribbon:3000`.

Your existing production `web` (`v5`) and `caddy` (`:8080`) remain untouched unless you choose to switch over.

## 1. Deploy alongside the running app (on `guardobox`)

After merging this PR and pulling `main`:

```bash
cd /home/vipul/workspace/creatoros
git pull origin main
docker compose --profile ribbon up -d --build web-ribbon caddy-ribbon
```

Check health:

```bash
docker compose --profile ribbon ps web-ribbon caddy-ribbon
curl -sf http://127.0.0.1:8088/healthz
```

## 2. Expose safely over HTTPS with Tailscale Serve

Because the API sets `Secure` session cookies on HTTPS requests (and Chrome requires HTTPS for microphone Dictate), map a second Tailscale Serve port to `127.0.0.1:8088` without touching your existing root mapping:

```bash
sudo tailscale serve --bg --https=8443 http://127.0.0.1:8088
tailscale serve status
```

Open `https://<your-guardobox-tailnet-host>:8443` right next to your live Kemokem tab to compare every screen side by side:

- Sign in normally (same owner account, same live data, same video previews).
- A subtle **`Ribbon Preview`** pill in the top header confirms which window you are looking at.
- Any real edit (projects, tasks, publishing, Creative Studio renders) writes to the same live database.

## 3. Tear down the parallel preview (any time)

```bash
docker compose --profile ribbon rm -sf web-ribbon caddy-ribbon
sudo tailscale serve --https=8443 off
```

## 4. Transition Ribbon to your main app (when approved)

Once you are happy with every screen, you can promote Ribbon to the default `web` build with zero downtime risk by setting:

```yaml
# in docker-compose.yml under services.web.build.args
NEXT_PUBLIC_CREATOROS_UX_V5: '0'
NEXT_PUBLIC_CREATOROS_UX_RIBBON: '1'
```

Rebuild `web` (`docker compose up -d --build web`) and remove the temporary `ribbon` profile & Tailscale `:8443` mapping whenever you're ready.
