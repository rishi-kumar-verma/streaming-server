import React from "react";
import { Link, Navigate } from "react-router-dom";
import { gql, useQuery, useMutation } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * Creator's own video library. Unlike the public listing this returns
 * EVERY video the user has uploaded, including in-flight transcodes,
 * private uploads, and ones whose transcoder run failed (so they can
 * be retried via `npm run transcode:retry`).
 *
 * Lives behind /me/videos and is only useful for the `creator` and
 * `admin` roles — non-creators get bounced to the home page.
 */
const MY_VIDEOS = gql`
  query MyVideos($limit: Int!) {
    myVideos(limit: $limit) {
      id
      title
      description
      status
      visibility
      thumbnailUrl
      durationSeconds
      views
      likes
      createdAt
    }
  }
`;

const UPDATE_VIDEO = gql`
  mutation UpdateVideo($id: ID!, $input: UpdateVideoInput!) {
    updateVideo(id: $id, input: $input) {
      id
      title
      description
      visibility
      status
    }
  }
`;

const DELETE_VIDEO = gql`
  mutation DeleteVideo($id: ID!) {
    deleteVideo(id: $id)
  }
`;

const STATUS_META = {
  uploaded: { label: "Uploaded", color: "#94a3b8", help: "Waiting in the transcode queue." },
  processing: { label: "Processing", color: "#facc15", help: "FFmpeg is generating HLS renditions." },
  ready: { label: "Live", color: "#10b981", help: "Available for playback." },
  failed: { label: "Failed", color: "#f43f5e", help: "Transcode failed — try `npm run transcode:retry`." },
};

const VISIBILITY_OPTIONS = [
  { value: "public", label: "Public", help: "Anyone can find and watch.", color: "#0ea5e9" },
  { value: "unlisted", label: "Unlisted", help: "Only people with the link.", color: "#a78bfa" },
  { value: "private", label: "Private", help: "Only you. Acts as a draft.", color: "#64748b" },
];
const VISIBILITY_META = Object.fromEntries(VISIBILITY_OPTIONS.map((o) => [o.value, o]));

export default function MyVideosPage() {
  const { user } = useAuth();
  const { data, loading, error, refetch } = useQuery(MY_VIDEOS, {
    variables: { limit: 50 },
    fetchPolicy: "cache-and-network",
    pollInterval: 8000, // surface status transitions without manual reload
    skip: !user,
  });

  if (!user) return <Navigate to="/auth" replace />;
  if (user.role !== "creator" && user.role !== "admin") {
    return (
      <div className="empty">
        Only creator accounts can upload videos. Sign up again with role=creator.
      </div>
    );
  }

  if (loading && !data) return <div className="empty">Loading your library…</div>;
  if (error) return <div className="empty">Failed to load — {error.message}</div>;

  const items = data?.myVideos || [];

  return (
    <div className="my-videos">
      <header className="page-header">
        <div>
          <h1>My videos</h1>
          <p className="page-subtitle">
            {items.length} upload{items.length === 1 ? "" : "s"} ·
            {" "}{items.filter((v) => v.status === "ready").length} live ·
            {" "}{items.filter((v) => v.status === "processing" || v.status === "uploaded").length} processing ·
            {" "}{items.filter((v) => v.status === "failed").length} failed
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={() => refetch()}>↻ Refresh</button>
          <Link to="/upload" className="btn btn-primary">⬆️ New upload</Link>
        </div>
      </header>

      {items.length === 0 ? (
        <div className="empty">
          No videos yet. <Link to="/upload" style={{ color: "var(--accent)" }}>Upload your first one</Link>.
        </div>
      ) : (
        <div className="my-videos-grid">
          {items.map((v) => (
            <MyVideoRow key={v.id} video={v} onChanged={refetch} />
          ))}
        </div>
      )}
    </div>
  );
}

function MyVideoRow({ video, onChanged }) {
  const status = STATUS_META[video.status] || STATUS_META.uploaded;
  const visibility = VISIBILITY_META[video.visibility] || VISIBILITY_META.public;
  const isPlayable = video.status === "ready";

  // updateVideo writes back the canonical doc, so Apollo updates the
  // cache automatically. We still call onChanged() so polling resets.
  const [updateVideo, { loading: saving }] = useMutation(UPDATE_VIDEO, {
    onCompleted: () => onChanged && onChanged(),
    onError: (err) => alert(`Update failed: ${err.message}`),
  });

  // deleteVideo only returns a Boolean. We evict the entry from cache
  // ourselves so the row vanishes immediately, then trigger a refetch
  // to pick up server-side counts.
  const [deleteVideo, { loading: deleting }] = useMutation(DELETE_VIDEO, {
    variables: { id: video.id },
    update: (cache) => {
      cache.evict({ id: cache.identify({ __typename: "Video", id: video.id }) });
      cache.gc();
    },
    onCompleted: () => onChanged && onChanged(),
    onError: (err) => alert(`Delete failed: ${err.message}`),
  });

  const busy = saving || deleting;

  function changeVisibility(next) {
    if (next === video.visibility || busy) return;
    updateVideo({ variables: { id: video.id, input: { visibility: next } } });
  }

  function confirmDelete() {
    if (busy) return;
    const ok = window.confirm(
      `Delete "${video.title}"? This permanently removes the video, its renditions, comments and likes. This cannot be undone.`
    );
    if (ok) deleteVideo();
  }

  const thumb = (
    <div className="my-video-thumb">
      {video.thumbnailUrl ? (
        <img src={video.thumbnailUrl} alt="" />
      ) : (
        <div className="my-video-thumb-placeholder">{video.status}</div>
      )}
      {!!video.durationSeconds && (
        <div className="duration">{formatDuration(video.durationSeconds)}</div>
      )}
    </div>
  );

  return (
    <article className={`my-video-row ${deleting ? "is-deleting" : ""}`}>
      {isPlayable ? (
        <Link to={`/watch/${video.id}`} className="my-video-thumb-link">{thumb}</Link>
      ) : (
        <div className="my-video-thumb-link" aria-disabled="true">{thumb}</div>
      )}

      <div className="my-video-meta">
        <h3>
          {isPlayable ? (
            <Link to={`/watch/${video.id}`}>{video.title}</Link>
          ) : (
            video.title
          )}
        </h3>

        <div className="my-video-pills">
          <span
            className="status-pill"
            style={{ background: `${status.color}22`, color: status.color, borderColor: `${status.color}55` }}
            title={status.help}
          >
            ● {status.label}
          </span>
          <span
            className="status-pill"
            style={{ background: `${visibility.color}22`, color: visibility.color, borderColor: `${visibility.color}55` }}
          >
            {visibility.label}
          </span>
          <span className="muted-pill">
            {video.views.toLocaleString()} views · {timeAgo(video.createdAt)}
          </span>
        </div>

        {video.description && (
          <p className="my-video-desc">{video.description}</p>
        )}

        {video.status === "failed" && (
          <div className="my-video-help">
            Transcode failed. Run{" "}
            <code>npm run transcode:retry</code>{" "}
            from the repo root to retry, or check the transcoder logs.
          </div>
        )}

        <div className="my-video-actions">
          <div
            className="visibility-segmented"
            role="group"
            aria-label="Video visibility"
          >
            {VISIBILITY_OPTIONS.map((opt) => {
              const active = video.visibility === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={`vis-seg ${active ? "is-active" : ""}`}
                  onClick={() => changeVisibility(opt.value)}
                  disabled={busy}
                  title={opt.help}
                  style={active ? {
                    background: `${opt.color}22`,
                    color: opt.color,
                    borderColor: `${opt.color}66`,
                  } : undefined}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-danger"
            onClick={confirmDelete}
            disabled={busy}
          >
            {deleting ? "Deleting…" : "🗑 Delete"}
          </button>

          {saving && <span className="muted-pill">Saving…</span>}
        </div>
      </div>
    </article>
  );
}

function formatDuration(s) {
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${m}:${sec}`;
}

function timeAgo(iso) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
