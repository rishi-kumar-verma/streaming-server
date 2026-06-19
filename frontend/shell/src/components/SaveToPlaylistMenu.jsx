import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { gql, useMutation, useQuery } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * Save-to-playlist popover.
 *
 * Rendered as an anchored panel triggered by a "Save" button on the
 * watch page. Lists the caller's playlists with checkboxes — toggling
 * a checkbox calls addToPlaylist or removeFromPlaylist. Both mutations
 * are idempotent on the server so we can be loose with optimistic UI
 * here without risking duplicates.
 *
 * Includes an inline "Create new playlist" affordance so the user
 * never has to leave the watch page.
 */
const MY_PLAYLISTS = gql`
  query SaveMenuPlaylists {
    myPlaylists {
      id title videoIds visibility videoCount
    }
  }
`;

const ADD = gql`
  mutation Add($playlistId: ID!, $videoId: ID!) {
    addToPlaylist(playlistId: $playlistId, videoId: $videoId) {
      id videoIds videoCount
    }
  }
`;
const REMOVE = gql`
  mutation Rem($playlistId: ID!, $videoId: ID!) {
    removeFromPlaylist(playlistId: $playlistId, videoId: $videoId) {
      id videoIds videoCount
    }
  }
`;
const CREATE = gql`
  mutation CreateInline($input: CreatePlaylistInput!) {
    createPlaylist(input: $input) {
      id title videoIds videoCount visibility
    }
  }
`;

export default function SaveToPlaylistMenu({ videoId, onClose }) {
  const { user } = useAuth();
  const rootRef = useRef(null);
  const { data, loading, refetch } = useQuery(MY_PLAYLISTS, {
    skip: !user,
    fetchPolicy: "cache-and-network",
  });
  const [addMut] = useMutation(ADD);
  const [removeMut] = useMutation(REMOVE);
  const [createMut, createState] = useMutation(CREATE);

  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newVis, setNewVis] = useState("public");

  // Close on outside click or Esc.
  useEffect(() => {
    function onDown(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) onClose();
    }
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  if (!user) {
    return (
      <div className="save-menu" ref={rootRef}>
        <h4>Save to playlist</h4>
        <p style={{ color: "var(--text-mute)", fontSize: 13, margin: "8px 0 12px" }}>
          You need to sign in to save videos.
        </p>
        <Link className="btn btn-primary" to="/auth" style={{ width: "100%", textAlign: "center" }}>
          Sign in
        </Link>
      </div>
    );
  }

  const playlists = data?.myPlaylists || [];

  function toggle(pl) {
    const isIn = pl.videoIds.includes(videoId);
    if (isIn) {
      removeMut({
        variables: { playlistId: pl.id, videoId },
        optimisticResponse: {
          removeFromPlaylist: {
            __typename: "Playlist",
            id: pl.id,
            videoIds: pl.videoIds.filter((x) => x !== videoId),
            videoCount: Math.max(0, pl.videoCount - 1),
          },
        },
      });
    } else {
      addMut({
        variables: { playlistId: pl.id, videoId },
        optimisticResponse: {
          addToPlaylist: {
            __typename: "Playlist",
            id: pl.id,
            videoIds: [...pl.videoIds, videoId],
            videoCount: pl.videoCount + 1,
          },
        },
      });
    }
  }

  function createPlaylist(e) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    createMut({
      variables: {
        input: {
          title: newTitle.trim(),
          visibility: newVis,
          videoIds: [videoId], // start the new playlist with this video
        },
      },
      onCompleted: () => {
        setNewTitle("");
        setCreating(false);
        refetch();
      },
    });
  }

  return (
    <div className="save-menu" ref={rootRef} role="dialog" aria-label="Save to playlist">
      <div className="save-menu-head">
        <h4>Save to playlist</h4>
        <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
      </div>

      {loading && !playlists.length ? (
        <div className="save-menu-empty">Loading your playlists…</div>
      ) : (
        <ul className="save-menu-list">
          {playlists.length === 0 && (
            <li className="save-menu-empty">No playlists yet — create one below.</li>
          )}
          {playlists.map((pl) => {
            const isIn = pl.videoIds.includes(videoId);
            return (
              <li key={pl.id}>
                <label className="save-menu-row">
                  <input
                    type="checkbox"
                    checked={isIn}
                    onChange={() => toggle(pl)}
                  />
                  <span className="save-menu-title">{pl.title}</span>
                  <span className={`vis-pill vis-${pl.visibility}`}>{pl.visibility}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      <div className="save-menu-footer">
        {creating ? (
          <form onSubmit={createPlaylist} className="save-menu-create">
            <input
              autoFocus
              required
              placeholder="New playlist name"
              maxLength={120}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <select value={newVis} onChange={(e) => setNewVis(e.target.value)}>
              <option value="public">Public</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCreating(false)}
                disabled={createState.loading}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={createState.loading || !newTitle.trim()}
              >
                {createState.loading ? "Creating…" : "Create"}
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setCreating(true)}
            style={{ width: "100%" }}
          >
            ＋ Create new playlist
          </button>
        )}
      </div>
    </div>
  );
}
