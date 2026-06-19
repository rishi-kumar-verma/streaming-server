import React, { useState } from "react";
import { gql, useQuery, useMutation } from "@apollo/client";

/**
 * Comments microfrontend.
 *
 * - Lists existing comments for a video.
 * - Lets authenticated users post new comments.
 * - Optimistically updates the cache so the UI feels instant.
 */
const COMMENTS_QUERY = gql`
  query Comments($videoId: ID!) {
    comments(videoId: $videoId, limit: 50) {
      id
      videoId
      userId
      username
      content
      likes
      createdAt
    }
  }
`;

const CREATE_COMMENT = gql`
  mutation Create($input: CreateCommentInput!) {
    createComment(input: $input) {
      id videoId userId username content likes createdAt
    }
  }
`;

export default function Comments({ videoId }) {
  const [text, setText] = useState("");
  const { data, loading, error } = useQuery(COMMENTS_QUERY, { variables: { videoId } });
  const [create, createState] = useMutation(CREATE_COMMENT, {
    update(cache, { data: { createComment } }) {
      const prev = cache.readQuery({ query: COMMENTS_QUERY, variables: { videoId } });
      cache.writeQuery({
        query: COMMENTS_QUERY,
        variables: { videoId },
        data: { comments: [createComment, ...(prev?.comments || [])] },
      });
    },
  });

  async function submit(e) {
    e.preventDefault();
    const token = localStorage.getItem("streamly.token");
    if (!token) return alert("Sign in to comment");
    if (!text.trim()) return;
    await create({ variables: { input: { videoId, content: text.trim() } } });
    setText("");
  }

  return (
    <section style={{ marginTop: 24 }}>
      <h3 style={{ marginBottom: 12 }}>
        {data?.comments?.length || 0} Comments
      </h3>

      <form onSubmit={submit} style={{ display: "flex", gap: 8, marginBottom: 24 }}>
        <input
          className="comment-input"
          placeholder="Add a comment…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{
            flex: 1,
            background: "var(--bg)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "10px 12px",
            color: "var(--text)",
            fontFamily: "inherit",
          }}
        />
        <button type="submit" className="btn btn-primary" disabled={createState.loading}>
          Comment
        </button>
      </form>

      {loading && <div className="empty">Loading comments…</div>}
      {error && <div className="form-error">{error.message}</div>}

      <ul style={{ listStyle: "none", padding: 0, display: "flex", flexDirection: "column", gap: 16 }}>
        {data?.comments?.map((c) => (
          <li key={c.id} style={{ display: "flex", gap: 12 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: "50%",
                background: "var(--bg-elev-2)",
                display: "grid",
                placeItems: "center",
                fontSize: 14,
                fontWeight: 600,
                color: "var(--accent)",
                flexShrink: 0,
              }}
            >
              {c.username?.[0]?.toUpperCase()}
            </div>
            <div>
              <div style={{ fontSize: 13, color: "var(--text-mute)", marginBottom: 2 }}>
                @{c.username} · {new Date(c.createdAt).toLocaleString()}
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{c.content}</div>
              <div style={{ marginTop: 4, fontSize: 13, color: "var(--text-mute)" }}>
                👍 {c.likes}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
