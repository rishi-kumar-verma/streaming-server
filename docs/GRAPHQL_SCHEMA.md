# 🔮 GraphQL Schema Design

The single source of truth lives in
[`services/gateway/src/schema.js`](../services/gateway/src/schema.js).
This document explains the design choices.

---

## Domain types

```graphql
type User {
  id: ID!
  email: String!
  username: String!
  role: Role!
  avatarUrl: String
  subscriptions: [ID!]!
  createdAt: DateTime!
}

type Video {
  id: ID!
  title: String!
  description: String!
  creatorId: ID!
  creatorUsername: String!
  tags: [String!]!
  category: String!
  visibility: Visibility!
  status: VideoStatus!     # uploaded | processing | ready | failed
  hlsManifest: String      # /static/hls/<id>/master.m3u8
  thumbnailUrl: String
  durationSeconds: Int!
  views: Int!
  likes: Int!
  createdAt: DateTime!
  comments(limit: Int = 20): [Comment!]!
}
```

`Video.comments` is resolved with a per-request `DataLoader` so a feed
of N videos that each requests `comments(limit: 5)` collapses into a
single batched call to the comment service.

---

## Query design

```graphql
type Query {
  me: User
  video(id: ID!): Video
  videos(limit: Int = 20, cursor: String): VideoFeed!     @complexity(value: 5, multipliers: ["limit"])
  trending(limit: Int = 20): [Video!]!                    @complexity(value: 5, multipliers: ["limit"])
  personalized(limit: Int = 20): [Video!]!                @complexity(value: 5, multipliers: ["limit"])
  comments(videoId: ID!, limit: Int = 50): [Comment!]!    @complexity(value: 2, multipliers: ["limit"])
  notifications: [Notification!]!
}
```

- **Cursor pagination** on `videos`. The cursor is the last-seen
  `createdAt` ISO timestamp. This is naturally monotonic and survives
  inserts/deletes.
- **`trending` vs `personalized`** are the two recommendation entry
  points. `personalized` falls back to `trending` if no profile exists.
- **`@complexity`** directive feeds `graphql-query-complexity`. Fields
  with `multipliers: ["limit"]` cost `value × limit` per execution.

### Example: depth & complexity

```graphql
# This query has depth 4 and complexity ≈ 5×20 + 2×20 = 140.
{
  videos(limit: 20) {
    items {
      id
      title
      comments(limit: 5) {
        id
        content
      }
    }
  }
}
```

If you raise both limits to `100`, complexity becomes `5×100 + 2×100 = 700`,
still under the default 1000 cap. Crank to `200` and the gateway rejects
with `Query is too complex`.

---

## Mutation design

```graphql
type Mutation {
  register(input: RegisterInput!): AuthPayload!
  login(input: LoginInput!): AuthPayload!
  subscribe(creatorId: ID!): [ID!]!
  createComment(input: CreateCommentInput!): Comment!
  deleteComment(id: ID!): Boolean!
  toggleLike(videoId: ID!): LikePayload!
  recordView(videoId: ID!): Int!
  markNotificationRead(id: ID!): Notification!
}
```

- `toggleLike` returns `{ liked, count }` so the UI updates without a
  refetch.
- `recordView` is a mutation rather than a query side-effect because it
  changes server state. It is intentionally fire-and-forget (clients
  may swallow errors).
- Uploads are **NOT** mutations. Multipart bodies bypass the gateway and
  hit `video-service` directly — the gateway's job is queries, not big
  binary streams.

---

## Errors & extensions

`formatError` in the gateway logs every error and forwards
`extensions.code` to the client (e.g. `GRAPHQL_VALIDATION_FAILED` for
depth-limit, `UNAUTHENTICATED`). The shell's Apollo client surfaces
`error.message` directly to forms.

---

## Sample queries

```graphql
# Home feed
query Feed { personalized(limit: 24) { id title creatorUsername thumbnailUrl views } }

# Watch page
query Watch($id: ID!) {
  video(id: $id) {
    id title description hlsManifest thumbnailUrl views likes createdAt
    comments(limit: 50) { id content username createdAt likes }
  }
}

# Optimistic like
mutation Like($id: ID!) { toggleLike(videoId: $id) { liked count } }
```
