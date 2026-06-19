# 📨 Kafka Topics & Event Flow

All cross-service communication that doesn't require an immediate
response flows through Kafka. Producers emit a JSON envelope:

```json
{
  "event": "VideoUploaded",
  "emittedBy": "video-service",
  "emittedAt": "2026-06-15T12:34:56.000Z",
  "payload": { "...": "domain object" }
}
```

The Kafka **key** is the natural id of the aggregate (e.g. `videoId`),
which guarantees per-aggregate ordering on a single partition.

---

## Topic catalogue

| Topic                    | Partitions | Producer            | Consumers                              |
| ------------------------ | ---------- | ------------------- | -------------------------------------- |
| `user.registered`        | 3          | auth                | recommendation, notification (future)  |
| `user.subscribed`        | 3          | auth                | recommendation, notification           |
| `video.uploaded`         | 6          | video               | (analytics)                            |
| `video.transcoded`       | 6          | video               | recommendation, notification           |
| `video.viewed`           | 12         | video               | recommendation                         |
| `comment.created`        | 6          | comment             | notification                           |
| `like.toggled`           | 6          | comment             | recommendation                         |
| `notification.dispatch`  | 3          | notification        | (websocket / push)                     |
| `platform.dlq`           | 3          | shared lib          | (manual inspection / replay tooling)   |

---

## Critical flows

### 1. Upload → playback

```
creator       video-service                Kafka                consumers
  │  POST /upload   │                          │                       │
  ├────────────────►│                          │                       │
  │                 │  202 Accepted            │                       │
  │◄────────────────┤                          │                       │
  │                 │                          │                       │
  │                 │ ─emit video.uploaded──► │                       │
  │                 │                          ├── analytics          │
  │                 │                          │                       │
  │                 │ ffmpeg → HLS …            │                       │
  │                 │                          │                       │
  │                 │ ─emit video.transcoded──►│                       │
  │                 │                          ├── recommendation     │
  │                 │                          ├── notification ──► fan-out
```

### 2. Like → recommendation re-weight

```
viewer    comment-service           Kafka                  recommendation-svc
  │ POST /likes/:id │                  │                          │
  ├────────────────►│                  │                          │
  │                 │ ─emit like.toggled►                         │
  │                 │                  ├──────────────────────────►│
  │                 │                  │                          │ score+=3
  │                 │                  │                          │ tagWeights++
```

### 3. New subscriber → notify creator + adjust feed

```
viewer        auth-service                    Kafka            notification-svc
  │ POST /subscribe/:cid │                       │                    │
  ├─────────────────────►│ ─emit user.subscribed►│                    │
  │                      │                       ├────────────────────►│
  │                      │                       │            create  │
  │                      │                       │            Notif.  │
  │                      │                       ├──notification.dispatch
```

---

## Operational practices

- **Idempotent consumers** — `findOneAndUpdate({...}, { $set, $inc, $upsert })`
  is used everywhere so a replayed event has no side effects.
- **DLQ replay tool** — drain `platform.dlq` with a CLI that re-emits
  the original payload onto the original topic (left as an exercise; the
  envelope already contains `originalTopic`).
- **Schema evolution** — add fields, never remove. If a breaking change
  is required, version the topic (e.g. `video.uploaded.v2`) and migrate
  consumers.
- **Throughput tuning** — partition counts above are dev-friendly. In
  production, target ~10 MB/s per partition and add partitions before a
  topic becomes a bottleneck. Re-keying changes the partitioner and
  breaks ordering guarantees, so plan accordingly.
