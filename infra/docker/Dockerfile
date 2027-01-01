# syntax=docker/dockerfile:1
# One multi-stage Dockerfile for every Node service. Targets: migrate, api, worker, web.

FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm CI=true NEXT_TELEMETRY_DISABLED=1
ENV PATH=$PNPM_HOME:$PATH
RUN npm install -g pnpm@12.11.2 && apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Manifests first so the dependency layer is cached until a package.json or the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/scanner-agent/package.json apps/scanner-agent/
COPY packages/connectors/package.json packages/connectors/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/services/package.json packages/services/
COPY tests/integration/package.json tests/integration/
COPY tests/e2e/package.json tests/e2e/
RUN pnpm install --frozen-lockfile
COPY . .
# Next.js bakes rewrites and NEXT_PUBLIC_* at build time.
# V5=1 is the current production interface; RIBBON=1 builds the parallel Ribbon UX preview app.
ARG NEXT_PUBLIC_CREATOROS_UX_V5=1
ENV NEXT_PUBLIC_CREATOROS_UX_V5=$NEXT_PUBLIC_CREATOROS_UX_V5
ARG NEXT_PUBLIC_CREATOROS_UX_RIBBON=0
ENV NEXT_PUBLIC_CREATOROS_UX_RIBBON=$NEXT_PUBLIC_CREATOROS_UX_RIBBON
ENV API_INTERNAL_URL=http://api:4000
RUN pnpm --filter @creatoros/api build && pnpm --filter @creatoros/worker build && pnpm --filter @creatoros/web build

# ---- shared runtime base: Node + a Postgres 17 client (pg_dump/pg_restore must be >= the server version) ----
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 \
 && apt-get purge -y curl gnupg && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN mkdir -p /data && chown node:node /data

FROM runtime AS app
COPY --from=build --chown=node:node /app /app
USER node

FROM app AS migrate
CMD ["node", "apps/api/dist/migrate.js"]

FROM app AS api
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]

FROM app AS worker
ARG YT_DLP_VERSION=2026.12.12
ARG YT_DLP_SHA256=57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core python3 python3-venv chromium curl libgl1 libglib2.0-0 libgles2 libegl1 \
 && curl -fsSL --retry 3 "https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/yt-dlp_linux" -o /usr/local/bin/yt-dlp \
 && echo "${YT_DLP_SHA256}  /usr/local/bin/yt-dlp" | sha256sum -c - \
 && chmod 0755 /usr/local/bin/yt-dlp \
 && python3 -m venv /opt/ugc-vad \
 && /opt/ugc-vad/bin/pip install --no-cache-dir --only-binary=:all: --require-hashes -r /app/infra/docker/ugc-vad-requirements.txt \
 && python3 -m venv /opt/ugc-face \
 && /opt/ugc-face/bin/pip install --no-cache-dir --only-binary=:all: mediapipe==0.10.35 opencv-contrib-python==4.12.0.88 \
 && mkdir -p /opt/kemokem-models \
 && curl -fsSL --retry 3 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' -o /opt/kemokem-models/face_landmarker.task \
 && echo '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff  /opt/kemokem-models/face_landmarker.task' | sha256sum -c - \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* \
 && /opt/ugc-face/bin/python -c 'import cv2, mediapipe; from mediapipe.tasks.python.vision import FaceLandmarker'
ENV UGC_VAD_PYTHON=/opt/ugc-vad/bin/python
ENV KEMOKEM_FACE_PYTHON=/opt/ugc-face/bin/python
ENV KEMOKEM_FACE_MODEL=/opt/kemokem-models/face_landmarker.task
ENV UGC_CREATIVE_RENDERER=/app/apps/web/creative-renderer/render.mjs
ENV UGC_CHROME=/usr/bin/chromium
USER node
CMD ["node", "apps/worker/dist/main.js"]

# ---- web: Next.js standalone output (no dev dependencies, no sources) ----
FROM node:22-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
