import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { gql, useMutation, useQuery } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * Single-playlist view.
 *
 * Two main affordances:
 *   - "Play all" → opens the watch page on item #0 with ?list=<id>&i=0
 *     so the player auto-advances through the queue.
 *   - Drag-handle reorder (▲ / ▼ buttons for accessibility) — the owner
 *     sees these controls; viewers don't. Reorder writes the full
 *     ordered videoIds back to the server which enforces set-equality.
 *
 * Deleting a video from the list calls removeFromPlaylist (it does NOT
 * delete the underlying video — the source of truth lives in /videos).
 */
const PLAYLIST = gql`
  query Playlist($id: ID!) {
    playlist(id: $id) {
      id title description ownerId ownerUsername visibility
      videoIds videoCount thumbnailUrl updatedAt
      videos {
        id title creatorUsername thumbnailUrl durationSeconds views
      }
    }
  }
`;

const UPDATE_PLAYLIST = gql`
  mutation UpdatePlaylist($id: ID!, $input: UpdatePlaylistInput!) {
    updatePlaylist(id: $id, input: $input) {
      id videoIds videoCount thumbnailUrl
      videos {
        id title creatorUsername thumbnailUrl durationSeconds views
      }
    }
  }
`;

const REMOVE_FROM_PLAYLIST = gql`
  mutation RemoveFromPlaylist($playlistId: ID!, $videoId: ID!) {
    removeFromPlaylist(playlistId: $playlistId, videoId: $videoId) {
      id videoIds videoCount thumbnailUrl
      videos {
        id title creatorUsername thumbnailUrl durationSeconds views
      }
    }
  }
`;

export default function PlaylistPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();

  const { data, loading, error } = useQuery(PLAYLIST, {
    variables: { id },
    fetchPolicy: "cache-and-network",
  });
  const [updatePlaylist, updateState] = useMutation(UPDATE_PLAYLIST);
  const [removeFromPlaylist] = useMutation(REMOVE_FROM_PLAYLIST);

  if (loading && !data) return <div className="empty">Loading playlist…</div>;
  if (error || !data?.playlist) {
    return (
      <div className="empty">
        Playlist not found, or you don't have access to it.
      </div>
    );
  }

  const pl = data.playlist;
  const isOwner = !!user && user.id === pl.ownerId;
  const videos = pl.videos || [];

  function playAll(startIndex = 0) {
    if (!videos[startIndex]) return;
    nav(`/watch/${videos[startIndex].id}?list=${pl.id}&i=${startIndex}`);
  }

  function move(idx, delta) {
    const next = idx + delta;
    if (next < 0 || next >= videos.length) return;
    const ids = videos.map((v) => v.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(next, 0, moved);
    updatePlaylist({
      variables: { id: pl.id, input: { videoIds: ids } },
      optimisticResponse: {
        updatePlaylist: {
          __typename: "Playlist",
          id: pl.id,
          videoIds: ids,
          videoCount: ids.length,
          thumbnailUrl: pl.thumbnailUrl,
          videos: ids.map((vid) => videos.find((v) => v.id === vid)),
        },
      },
    });
  }

  function remove(videoId) {
    removeFromPlaylist({
      variables: { playlistId: pl.id, videoId },
      optimisticResponse: {
        removeFromPlaylist: {
          __typename: "Playlist",
          id: pl.id,
          videoIds: pl.videoIds.filter((x) => x !== videoId),
          videoCount: pl.videoCount - 1,
          thumbnailUrl: pl.thumbnailUrl,
          videos: videos.filter((v) => v.id !== videoId),
        },
      },
    });
  }

  return (
    <div className="playlist-page">
      <aside className="playlist-sidebar">
        <div
          className="playlist-cover"
          style={pl.thumbnailUrl ? { backgroundImage: `url(${pl.thumbnailUrl})` } : undefined}
        >
          {!pl.thumbnailUrl && <span>🎞️</span>}
          <div className="playlist-cover-grad" />
          <div className="playlist-cover-count">
            ≣ {pl.videoCount} video{pl.videoCount === 1 ? "" : "s"}
          </div>
        </div>
        <h1 style={{ margin: "16px 0 6px" }}>{pl.title}</h1>
        <div className="playlist-meta">
          by <Link to={`/channel/${pl.ownerId}`}>@{pl.ownerUsername}</Link>{" "}
          · <span className={`vis-pill vis-${pl.visibility}`}>{pl.visibility}</span>
        </div>
        {pl.description && <p className="playlist-desc">{pl.description}</p>}

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
          <button
            className="btn btn-primary"
            disabled={videos.length === 0}
            onClick={() => playAll(0)}
          >
            ▶ Play all
          </button>
          {videos.length > 1 && (
            <button className="btn" onClick={() => playAll(Math.floor(Math.random() * videos.length))}>
              🔀 Shuffle
            </button>
          )}
        </div>
      </aside>

      <main className="playlist-main">
        {videos.length === 0 ? (
          <div className="empty">
            <p>This playlist is empty.</p>
            {isOwner && (
              <p style={{ color: "var(--text-mute)", fontSize: 13, marginTop: 8 }}>
                Open any video and hit <strong>＋ Save</strong> to add it here.
              </p>
            )}
          </div>
        ) : (
          <ol className="playlist-rows">
            {videos.map((v, i) => (
              <li key={v.id} className="playlist-row">
                <div className="playlist-row-index">{i + 1}</div>
                <Link to={`/watch/${v.id}?list=${pl.id}&i=${i}`} className="playlist-row-thumb">
                  {v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" />}
                  {!!v.durationSeconds && (
                    <div className="duration">{formatDuration(v.durationSeconds)}</div>
                  )}
                </Link>
                <div className="playlist-row-body">
                  <Link to={`/watch/${v.id}?list=${pl.id}&i=${i}`}>
                    <h3>{v.title}</h3>
                  </Link>
                  <div className="playlist-row-meta">
                    @{v.creatorUsername} · {(v.views || 0).toLocaleString()} views
                  </div>
                </div>
                {isOwner && (
                  <div className="playlist-row-actions">
                    <button
                      className="icon-btn"
                      aria-label="Move up"
                      title="Move up"
                      disabled={i === 0 || updateState.loading}
                      onClick={() => move(i, -1)}
                    >
                      ▲
                    </button>
                    <button
                      className="icon-btn"
                      aria-label="Move down"
                      title="Move down"
                      disabled={i === videos.length - 1 || updateState.loading}
                      onClick={() => move(i, 1)}
                    >
                      ▼
                    </button>
                    <button
                      className="icon-btn"
                      aria-label="Remove from playlist"
                      title="Remove"
                      onClick={() => remove(v.id)}
                    >
                      ✕
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </main>
    </div>
  );
}

function formatDuration(s) {
  if (!s || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}
