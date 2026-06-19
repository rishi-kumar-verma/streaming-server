import React, { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { gql, useMutation, useQuery } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * "Your playlists" page.
 *
 * Shows every playlist the caller owns, with an inline create form
 * at the top. Click-through opens /playlist/:id where the videos can
 * be reordered, played in sequence, etc.
 */
const MY_PLAYLISTS = gql`
  query MyPlaylists {
    myPlaylists {
      id title description videoCount visibility thumbnailUrl
      ownerUsername updatedAt
    }
  }
`;

const CREATE_PLAYLIST = gql`
  mutation CreatePlaylist($input: CreatePlaylistInput!) {
    createPlaylist(input: $input) {
      id title description videoCount visibility thumbnailUrl
      ownerUsername updatedAt
    }
  }
`;

const DELETE_PLAYLIST = gql`
  mutation DeletePlaylist($id: ID!) { deletePlaylist(id: $id) }
`;

export default function PlaylistsPage() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/auth?next=/me/playlists" replace />;

  const { data, loading, error, refetch } = useQuery(MY_PLAYLISTS, {
    fetchPolicy: "cache-and-network",
  });

  const [createOpen, setCreateOpen] = useState(false);

  const playlists = data?.myPlaylists || [];

  return (
    <div className="playlists-page">
      <div className="playlists-head">
        <div>
          <h1 style={{ margin: 0 }}>Your playlists</h1>
          <p className="playlists-sub">
            Group videos into a queue that plays back-to-back. Public playlists
            show up on your channel.
          </p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => setCreateOpen((x) => !x)}
        >
          {createOpen ? "Close" : "＋ New playlist"}
        </button>
      </div>

      {createOpen && (
        <CreatePlaylistForm
          onCancel={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            refetch();
          }}
        />
      )}

      {loading && !playlists.length ? (
        <div className="empty">Loading playlists…</div>
      ) : error ? (
        <div className="empty">Could not load playlists — {error.message}</div>
      ) : playlists.length === 0 ? (
        <div className="empty" style={{ marginTop: 16 }}>
          <p>You haven't created any playlists yet.</p>
          <p style={{ color: "var(--text-mute)", fontSize: 13, marginTop: 8 }}>
            Use the <strong>＋ New playlist</strong> button above, or hit
            “Save” on any video to start one.
          </p>
        </div>
      ) : (
        <div className="playlist-grid">
          {playlists.map((p) => (
            <PlaylistCard key={p.id} pl={p} onDelete={() => refetch()} />
          ))}
        </div>
      )}
    </div>
  );
}

function CreatePlaylistForm({ onCancel, onCreated }) {
  const [form, setForm] = useState({
    title: "",
    description: "",
    visibility: "public",
  });
  const [create, { loading, error }] = useMutation(CREATE_PLAYLIST, {
    onCompleted: onCreated,
  });

  return (
    <form
      className="playlist-create-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (form.title.trim().length < 1) return;
        create({
          variables: {
            input: {
              title: form.title.trim(),
              description: form.description,
              visibility: form.visibility,
            },
          },
        });
      }}
    >
      <div className="form-row">
        <label htmlFor="pl-title">Playlist title</label>
        <input
          id="pl-title"
          autoFocus
          required
          maxLength={120}
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          placeholder="e.g. Lo-fi study session"
        />
      </div>
      <div className="form-row">
        <label htmlFor="pl-desc">Description <span className="hint">(optional)</span></label>
        <textarea
          id="pl-desc"
          rows={2}
          maxLength={2000}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </div>
      <div className="form-row">
        <label htmlFor="pl-vis">Visibility</label>
        <select
          id="pl-vis"
          value={form.visibility}
          onChange={(e) => setForm({ ...form, visibility: e.target.value })}
        >
          <option value="public">Public — anyone can view</option>
          <option value="unlisted">Unlisted — link only</option>
          <option value="private">Private — only you</option>
        </select>
      </div>
      {error && <div className="form-error">{error.message}</div>}
      <div className="upload-actions" style={{ marginTop: 4 }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={loading}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={loading || !form.title.trim()}>
          {loading ? "Creating…" : "Create"}
        </button>
      </div>
    </form>
  );
}

function PlaylistCard({ pl, onDelete }) {
  const [del] = useMutation(DELETE_PLAYLIST, { onCompleted: onDelete });

  function tryDelete(e) {
    e.preventDefault();
    e.stopPropagation();
    if (window.confirm(`Delete the playlist "${pl.title}"? Videos themselves are not removed.`)) {
      del({ variables: { id: pl.id } });
    }
  }

  return (
    <Link to={`/playlist/${pl.id}`} className="playlist-card">
      <div className="playlist-card-thumb">
        {pl.thumbnailUrl ? (
          <img src={pl.thumbnailUrl} alt="" />
        ) : (
          <div className="playlist-card-thumb-empty">🎞️</div>
        )}
        <div className="playlist-card-count">
          ≣ {pl.videoCount} video{pl.videoCount === 1 ? "" : "s"}
        </div>
      </div>
      <div className="playlist-card-body">
        <h3>{pl.title}</h3>
        <div className="playlist-card-meta">
          <span className={`vis-pill vis-${pl.visibility}`}>{pl.visibility}</span>
          <span>· Updated {timeAgo(pl.updatedAt)}</span>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm playlist-card-del"
          onClick={tryDelete}
          aria-label={`Delete ${pl.title}`}
        >
          Delete
        </button>
      </div>
    </Link>
  );
}

function timeAgo(iso) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
