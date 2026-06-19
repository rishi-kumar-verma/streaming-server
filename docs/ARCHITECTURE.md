# 🏛️ Architecture

A high-level view of the streaming platform.

```
                ┌────────────────────────────────────────────────────┐
                │                   Browser                          │
                │  ┌──────────────────────────────────────────────┐  │
                │  │ shell (host, :3000)                          │  │
                │  │  ┌─────────┐ ┌─────────┐ ┌────────────┐     │  │
                │  │  │ mf-auth │ │mf-player│ │mf-upload   │ ... │  │
                │  │  │ :3001   │ │ :3002   │ │ :3003      │     │  │
                │  │  └─────────┘ └─────────┘ └────────────┘     │  │
                │  │      ▲ Module Federation remoteEntry.js     │  │
                │  └──────┼───────────────────────────────────────┘  │
                │         │ GraphQL over HTTP                         │
                └─────────┼───────────────────────────────────────────┘
                          ▼
                ┌──────────────────────────────────────┐
                │ GraphQL Gateway (Apollo, :4000)      │
                │ • JWT context                        │
                │ • Depth + complexity validation      │
                │ • Token-bucket rate limiter (Redis)  │
                │ • DataLoader batching                │
                └──┬───────────┬───────────┬────────┬──┘
                   │           │           │        │
   HTTP (REST)     │           │           │        │
                   ▼           ▼           ▼        ▼
            ┌─────────┐ ┌──────────┐ ┌─────────┐ ┌─────────────┐
            │  auth   │ │  video   │ │ comment │ │ recommend.  │
            │  :4001  │ │  :4002   │ │  :4003  │ │   :4004     │
            └────┬────┘ └────┬─────┘ └────┬────┘ └──────┬──────┘
                 │           │            │             │
                 │   ┌───────┴───────┐    │             │
                 │   │  ffmpeg (HLS) │    │             │
                 │   └───────────────┘    │             │
                 ▼           ▼            ▼             ▼
        ┌──────────────────────────────────────────────────┐
        │                       Kafka                      │
        │  user.registered  user.subscribed                │
        │  video.uploaded   video.transcoded video.viewed  │
        │  comment.created  like.toggled                   │
        │  notification.dispatch    platform.dlq           │
        └────────┬───────────────────────────────┬─────────┘
                 │                               │
                 ▼                               ▼
        ┌────────────────┐                ┌────────────────┐
        │ notification   │                │   MongoDB      │
        │   :4005        │                │ (per-service)  │
        └────────────────┘                └────────────────┘
```

---

## Frontend — microfrontends

The shell is a thin React app that owns routing, navigation, and global
auth state. Domain UIs are **remote ES modules** loaded via Vite's Module
Federation plugin:

| MFE                    | Port | Exposes                | Owns                                    |
| ---------------------- | ---- | ---------------------- | --------------------------------------- |
| `mf-auth`              | 3001 | `./AuthApp`            | Sign-up, sign-in forms                  |
| `mf-video-player`      | 3002 | `./VideoPlayer`        | HLS playback (hls.js + native fallback) |
| `mf-video-upload`      | 3003 | `./UploadApp`          | Multipart upload with progress          |
| `mf-comments`          | 3004 | `./Comments`           | Comments list + composer                |
| `mf-recommendations`   | 3005 | `./Recommendations`    | Trending + personalized feeds           |

**Why Module Federation?** Each MFE is independently deployable: a fix to
the player ships without redeploying the shell, and teams can choose
their own release cadence. Shared deps (`react`, `react-dom`,
`@apollo/client`) are deduplicated at runtime.

---

## Backend — microservices

Each service owns its own MongoDB database (`streaming_auth`,
`streaming_video`, `streaming_engagement`, `streaming_reco`,
`streaming_notifications`) — true polyglot persistence boundaries.

Communication patterns:

- **Synchronous** (gateway → service): REST + JWT. Used for queries that
  need an immediate response.
- **Asynchronous** (service → service): Kafka topics with JSON envelopes.
  Used for fan-out events that downstream services react to (e.g. video
  uploaded → recommendations index → notifications fan-out).

### Why this split?

- The gateway is the only public surface. Downstream services bind to
  `localhost` in dev and to internal addresses in production.
- The gateway never holds business state — every read goes to a service
  via REST so caching can be added per call.
- Heavy operations (uploads, transcoding) **bypass** GraphQL entirely:
  uploading a 1 GB file via multipart to the video service is much
  faster than streaming it through Apollo.

---

## Query limiting

The gateway protects itself with three independent layers:

1. **Depth limit** (`graphql-depth-limit`): rejects queries deeper than
   `GQL_MAX_DEPTH` (default 8). Prevents recursive blow-ups via nested
   `comments { author { videos { comments {...} } } }`.
2. **Complexity limit** (`graphql-query-complexity`): each schema field
   has a `@complexity` extension; total cost per query is capped at
   `GQL_MAX_COMPLEXITY` (default 1000). List fields multiply by `limit`
   so requesting 1000 items costs 1000× the per-item cost.
3. **Rate limit** (`rate-limiter-flexible` + Redis): per-user (JWT) and
   per-IP token bucket of `GQL_RATE_LIMIT_PER_MIN` requests per minute.
   Falls back to in-memory limiting when Redis is unavailable.

---

## Security

- JWTs are signed with `JWT_SECRET` (HS256) and verified independently
  by every service. The gateway only **decodes** for context — services
  re-validate.
- Role-based access is enforced at the route level
  (`requireRole('creator')`, `requireRole('admin')`).
- Helmet + CORS + JSON body limits are applied to every Express app.
- Multer rejects non-`video/*` mime types and caps uploads at 2 GB.

---

## Fault tolerance

- Kafka producers run **idempotent** with `acks=all`.
- Each consumer wraps its handler in try/catch and forwards poisoned
  messages onto `platform.dlq` instead of getting stuck.
- Mongo schemas use `upsert` for read-models so replays are safe.
- Graceful shutdown disconnects producers + Mongo on SIGINT.
