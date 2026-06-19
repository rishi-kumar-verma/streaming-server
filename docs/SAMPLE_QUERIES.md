# 🧪 Sample GraphQL Operations

Paste these into Apollo Sandbox (<http://localhost:4000/graphql>) once
your services are running.

> **Tip** — set the `Authorization` header to `Bearer <token>` in the
> sandbox sidebar after logging in to enable mutations like `subscribe`,
> `createComment`, and `toggleLike`.

---

## Auth

```graphql
mutation Register {
  register(input: {
    email: "alice@example.com",
    username: "alice",
    password: "supersecret",
    role: creator
  }) {
    token
    user { id username role }
  }
}

mutation Login {
  login(input: { email: "alice@example.com", password: "supersecret" }) {
    token
    user { id username role }
  }
}

query Me { me { id email username role subscriptions } }
```

## Discovery

```graphql
query Trending { trending(limit: 12) { id title creatorUsername thumbnailUrl views } }
query Personal { personalized(limit: 12) { id title creatorUsername thumbnailUrl views } }

query Feed($cursor: String) {
  videos(limit: 20, cursor: $cursor) {
    items { id title thumbnailUrl creatorUsername views durationSeconds }
    nextCursor
  }
}
```

## Watch page

```graphql
query Watch($id: ID!) {
  video(id: $id) {
    id title description hlsManifest thumbnailUrl
    views likes createdAt
    creatorId creatorUsername
    comments(limit: 50) { id username content likes createdAt }
  }
}

mutation Like($id: ID!) { toggleLike(videoId: $id) { liked count } }
mutation Sub($id: ID!)   { subscribe(creatorId: $id) }
mutation Comment($videoId: ID!, $content: String!) {
  createComment(input: { videoId: $videoId, content: $content }) {
    id content username createdAt
  }
}
```

## Notifications

```graphql
query Inbox { notifications { id title body link read createdAt } }
mutation MarkRead($id: ID!) { markNotificationRead(id: $id) { id read } }
```

---

## Triggering the query limiter

Run this query — it intentionally exceeds the default complexity cap of
1000 (5 × 200 + 2 × 200 = 1400):

```graphql
query TooBig { videos(limit: 200) { items { id comments(limit: 200) { id } } } }
```

Expected response:

```json
{
  "errors": [
    { "message": "Query is too complex: 1400 (max 1000). Please simplify it." }
  ]
}
```

A query nested deeper than 8 levels is rejected by `graphql-depth-limit`
before resolution starts.

Hammer the endpoint with more than `GQL_RATE_LIMIT_PER_MIN` requests in
a minute (per IP / per-token suffix) and you will receive an HTTP `429`
with `{ "errors": [{ "message": "Too many requests, please slow down." }] }`.
