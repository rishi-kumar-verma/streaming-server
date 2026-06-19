import React, { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { gql, useMutation } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * Create-or-update channel.
 *
 * Calling `createChannel` for the first time:
 *   1. populates `channelName`, `channelBanner`, optional avatar/bio
 *   2. promotes the user's role from "user" → "creator" on the server
 *   3. returns a freshly-signed JWT with the new role claim
 *
 * We pump the new token + user back into AuthContext via updateUser()
 * so the rest of the app immediately sees "creator" status (the
 * Upload button in the Topbar, the "Your videos" link in the sidebar,
 * etc.) without a re-login round-trip.
 *
 * Subsequent calls are treated as "edit channel" — no role change.
 */
const CREATE_CHANNEL = gql`
  mutation CreateChannel($input: CreateChannelInput!) {
    createChannel(input: $input) {
      token
      user {
        id email username role avatarUrl bio
        channelName channelBanner channelCreatedAt hasChannel
        subscriptions createdAt
      }
    }
  }
`;

export default function CreateChannelPage() {
  const { user, updateUser } = useAuth();
  const nav = useNavigate();

  // Must be signed in to land here. The route guard in App.jsx also
  // checks but a Navigate avoids a Suspense flicker.
  if (!user) return <Navigate to="/auth?next=/me/create-channel" replace />;

  const wasCreator = user.hasChannel || user.role === "creator" || user.role === "admin";

  const [form, setForm] = useState({
    channelName: user.channelName || user.username || "",
    bio: user.bio || "",
    channelBanner: user.channelBanner || "",
    avatarUrl: user.avatarUrl || "",
  });
  const [done, setDone] = useState(false);

  const [run, { loading, error }] = useMutation(CREATE_CHANNEL, {
    onCompleted: (data) => {
      const { token, user: nextUser } = data.createChannel;
      updateUser(token, nextUser);
      setDone(true);
      // Pause briefly so the success banner is visible, then bounce.
      setTimeout(() => nav("/me"), 1100);
    },
  });

  function submit(e) {
    e.preventDefault();
    const payload = {
      channelName: form.channelName.trim(),
      bio: form.bio.trim(),
      channelBanner: form.channelBanner.trim() || null,
      avatarUrl: form.avatarUrl.trim() || null,
    };
    if (payload.channelName.length < 2) return;
    run({ variables: { input: payload } });
  }

  return (
    <div className="form-card form-card-wide">
      <h2 style={{ margin: "0 0 4px" }}>
        {wasCreator ? "Edit your channel" : "Create your channel"}
      </h2>
      <p style={{ color: "var(--text-mute)", margin: "0 0 20px", fontSize: 14 }}>
        {wasCreator
          ? "Update how your channel appears across Streamly."
          : "Pick a channel name and you'll instantly be able to upload videos, build playlists, and grow an audience."}
      </p>

      <ChannelPreview form={form} username={user.username} />

      <form onSubmit={submit} style={{ marginTop: 20 }}>
        <div className="form-row">
          <div className="row-label-line">
            <label htmlFor="ch-name">Channel name *</label>
            <span className="char-count">{form.channelName.length}/100</span>
          </div>
          <input
            id="ch-name"
            required
            maxLength={100}
            value={form.channelName}
            onChange={(e) => setForm({ ...form, channelName: e.target.value })}
            placeholder={`e.g. ${user.username}'s Channel`}
          />
        </div>

        <div className="form-row">
          <div className="row-label-line">
            <label htmlFor="ch-bio">Channel description</label>
            <span className="char-count">{form.bio.length}/500</span>
          </div>
          <textarea
            id="ch-bio"
            rows={3}
            maxLength={500}
            value={form.bio}
            onChange={(e) => setForm({ ...form, bio: e.target.value })}
            placeholder="Tell viewers what your channel is about"
          />
        </div>

        <div className="form-row">
          <label htmlFor="ch-avatar">Avatar URL <span className="hint">(square image works best)</span></label>
          <input
            id="ch-avatar"
            type="url"
            value={form.avatarUrl}
            onChange={(e) => setForm({ ...form, avatarUrl: e.target.value })}
            placeholder="https://…"
          />
        </div>

        <div className="form-row">
          <label htmlFor="ch-banner">Banner URL <span className="hint">(wide landscape, ~1280×320)</span></label>
          <input
            id="ch-banner"
            type="url"
            value={form.channelBanner}
            onChange={(e) => setForm({ ...form, channelBanner: e.target.value })}
            placeholder="https://…"
          />
        </div>

        {error && <div className="form-error">{error.message}</div>}
        {done && (
          <div style={{ color: "#4ec76b", fontSize: 14, marginTop: 8 }}>
            {wasCreator ? "Channel updated ✓" : "🎉 Channel created — you can now upload videos!"}
          </div>
        )}

        <div className="upload-actions" style={{ marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => nav(-1)}
            disabled={loading}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading || form.channelName.trim().length < 2}
          >
            {loading
              ? "Saving…"
              : wasCreator
                ? "Save changes"
                : "Create channel"}
          </button>
        </div>
      </form>
    </div>
  );
}

function ChannelPreview({ form, username }) {
  const initials = (form.channelName || username || "?").slice(0, 2).toUpperCase();
  return (
    <div className="channel-preview">
      <div
        className="channel-preview-banner"
        style={
          form.channelBanner
            ? { backgroundImage: `url(${form.channelBanner})` }
            : undefined
        }
      >
        {!form.channelBanner && (
          <div className="channel-preview-banner-placeholder">
            Your banner will appear here
          </div>
        )}
      </div>
      <div className="channel-preview-row">
        <div
          className="channel-preview-avatar"
          style={
            form.avatarUrl
              ? { backgroundImage: `url(${form.avatarUrl})` }
              : undefined
          }
        >
          {!form.avatarUrl && <span>{initials}</span>}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="channel-preview-name">
            {form.channelName || <em style={{ color: "var(--text-mute)" }}>Channel name</em>}
          </div>
          <div style={{ color: "var(--text-mute)", fontSize: 13 }}>
            @{username}
          </div>
        </div>
      </div>
    </div>
  );
}
