# 🛠️ Setup

## Prerequisites

| Tool          | Version | Notes                                                  |
| ------------- | ------- | ------------------------------------------------------ |
| Node.js       | ≥ 20    | required by `node --watch` & `npm workspaces`          |
| Docker        | ≥ 24    | brings up Kafka, Mongo, Redis (+ optional LocalStack)  |
| ffmpeg        | ≥ 5     | required by the **transcoder-worker** running on host  |

Install ffmpeg on macOS: `brew install ffmpeg`. On Ubuntu:
`sudo apt-get install -y ffmpeg`.

---

## Storage driver: `local` (default) vs `s3`

The platform stores raw uploads + transcoded HLS via a **pluggable
storage driver** chosen by the `STORAGE_DRIVER` env var.

| Driver | What you need | Where bytes live | URLs look like |
| ------ | ------------- | ---------------- | -------------- |
| `local` *(default)* | Nothing extra — files land under `.storage/` in the repo. The video-service exposes signed `PUT /uploads/raw/*` and unsigned `GET /media/*` so the browser uploads to + plays back from your dev server. | `<repo>/.storage/originals/<userId>/<file>` and `.storage/hls/<videoId>/master.m3u8` | `http://localhost:4002/media/hls/<id>/master.m3u8` |
| `s3` | LocalStack (`docker compose --profile s3 up`) **or** real AWS S3 + CloudFront. Run `npm run s3:init` to create the bucket. | S3 bucket under `originals/`, `hls/`, `thumbnails/` | `http://localhost:8088/<key>?exp=...&sig=...` (dev edge cache) or signed CloudFront URLs (prod) |

Switch with one env line:

```properties
# .env
STORAGE_DRIVER=local      # default — no AWS needed
# STORAGE_DRIVER=s3       # opt in to LocalStack/AWS
```

When `STORAGE_DRIVER=local`, you can ignore every section below that
mentions LocalStack/S3 — the platform will run end-to-end without them.

---

## 1. Clone & configure

```bash
git clone <repo>
cd streaming-server
cp .env.example .env       # adjust JWT_SECRET, ports, etc.
```

## 2. Bring up infrastructure

```bash
# Local mode (default) — only the bits you actually need:
docker compose up -d

# S3 mode — adds LocalStack + nginx edge cache:
docker compose --profile s3 up -d
```

In **local mode** this starts:
- Kafka (KRaft mode) on `localhost:9092`
- Kafka UI on <http://localhost:8080>
- MongoDB on `localhost:27017`
- Redis on `localhost:6379`

In **S3 mode** you additionally get:
- LocalStack (S3) on <http://localhost:4566>
- Nginx edge cache (CDN) on <http://localhost:8088>

## 3. Install dependencies

```bash
npm install
```

`npm install` at the repo root installs every workspace in one go.

## 4. Bootstrap Kafka topics

```bash
npm run kafka:init
```

## 5. Bootstrap the S3 bucket *(only when STORAGE_DRIVER=s3)*

```bash
npm run s3:init
```

The script no-ops cleanly when `STORAGE_DRIVER=local`, so it's safe to
run from `npm run infra:init` either way.

## 6. Start everything

In one terminal:

```bash
npm run dev:services
```

In another:

```bash
npm run dev:frontend
```

The shell is now at <http://localhost:3000>, GraphQL at
<http://localhost:4000/graphql>. In S3 mode the local edge-cache CDN
sits at <http://localhost:8088>; in local mode the video-service
itself serves `/media/*` on port 4002.

---

## Smoke test

1. Visit <http://localhost:3000/auth>, register as a `creator`.
2. Visit `/upload`, drop a small `.mp4`. The browser will:
   1. Ask the gateway for a pre-signed upload URL.
   2. PUT the file straight to either S3/LocalStack (`s3` mode) or the
      video-service's `/uploads/raw/*` sink (`local` mode). The
      progress bar streams real bytes.
   3. Register the metadata via GraphQL.
3. The transcoder worker pool consumes `video.uploaded`, transcodes
   the source into HLS at 360p / 720p / 1080p, writes each segment
   back to storage, and emits `video.transcoded`.
4. The video-service listens to that event, marks the row `ready`,
   busts the Redis cache, and the home feed picks the video up.
5. Click into the video — the player loads HLS through whichever
   driver is active.
6. Open Kafka UI at <http://localhost:8080> and confirm events on
   `video.uploaded`, `video.transcoded`, `like.toggled`, etc.

If a transcode fails (e.g. you started the worker before installing
ffmpeg), fix the underlying issue then run
`npm run transcode:retry` to re-emit `video.uploaded` events for any
stuck rows.

---

## Project scripts

| Command                     | Purpose                                                    |
| --------------------------- | ---------------------------------------------------------- |
| `npm run dev:services`      | Run all backend microservices + worker                     |
| `npm run dev:frontend`      | Run all microfrontend dev servers                          |
| `npm run kafka:init`        | Create / update Kafka topics                               |
| `npm run s3:init`           | Create LocalStack bucket + CORS + policy *(skips in local)*|
| `npm run infra:init`        | Run kafka:init + s3:init together                          |
| `npm run transcode:retry`   | Re-emit `video.uploaded` for any failed rows               |
| `npm run build`             | Production build for every workspace                       |

You can also run a single workspace, e.g.
`npm run dev --workspace=services/auth-service`.

---

## Production deployment notes

- **Set `STORAGE_DRIVER=s3`** in production. The local driver is for
  dev-only convenience.
- Each service has its own `package.json`, so each builds into its own
  Docker image. Recommended layout: `Dockerfile` per workspace, all
  pulling from a shared base image with `node:20-alpine`.
- Replace LocalStack with real S3, set `S3_ENDPOINT=` empty so the AWS
  SDK uses the regional endpoint.
- Replace the nginx `edge-cache` with CloudFront or Cloudflare in front
  of the bucket. Configure `CDN_BASE_URL`, `CDN_KEY_PAIR_ID`, and
  `CDN_PRIVATE_KEY_PATH` to issue real CloudFront signed URLs from the
  shared `signCdnUrl` helper.
- Scale `transcoder-worker` horizontally — Kafka's consumer groups will
  partition `video.uploaded` work evenly.
- Run multiple replicas of every other consumer too (recommendation,
  notification); idempotent upserts make replays safe.
- Use a managed Kafka (Confluent Cloud, MSK) and managed Redis
  (ElastiCache / Upstash) for the rate limiter & cache.
- Front the gateway with an ingress that terminates TLS and adds an
  edge-level WAF + rate limit.
