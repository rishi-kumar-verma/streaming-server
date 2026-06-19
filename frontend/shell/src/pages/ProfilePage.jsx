import React from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { gql, useQuery, useMutation } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * Profile page — works in two modes:
 *
 *   /me            — owner view. Shows email, edit-profile button, and
 *                    the user's "My videos" link. Auth-only.
 *   /channel/:id   — public channel view. Hides email, exposes a
 *                    Subscribe button when viewing someone else's page.
 *
 * In both cases the bottom of the page lists the creator's *public*
 * ready-status videos via videosByCreator(). For your own page this is
 * the same set the rest of the world sees — the in-flight + private
 * uploads live on /me/videos instead.
 */

const ME_QUERY = gql`
  query Me {
    me {
      id email username role avatarUrl bio subscriptions createdAt
      channelName channelBanner channelCreatedAt hasChannel
    }
  }
`;

const USER_QUERY = gql`
  query User($id: ID!) {
    user(id: $id) {
      id username role avatarUrl bio subscriptions createdAt
      channelName channelBanner channelCreatedAt hasChannel
    }
  }
`;

const CHANNEL_VIDEOS = gql`
  query ChannelVideos($creatorId: ID!) {
    videosByCreator(creatorId: $creatorId, limit: 50) {
      id title creatorUsername thumbnailUrl durationSeconds views createdAt
    }
  }
`;

const CHANNEL_PLAYLISTS = gql`
  query ChannelPlaylists($ownerId: ID!) {
    playlistsByOwner(ownerId: $ownerId, limit: 12) {
      id title videoCount visibility thumbnailUrl updatedAt
    }
  }
`;

const SUBSCRIBE = gql`
  mutation Subscribe($id: ID!) {
    subscribe(creatorId: $id) { subscribed subscriptions }
  }
`;

export default function ProfilePage({ ownView = false }) {
  const { user: meUser } = useAuth();
  const params = useParams();

  if (ownView && !meUser) return <Navigate to="/auth" replace />;

  // Resolve which user's profile we're rendering. For /me we kick off
  // ME_QUERY so the data is always live (covers the "I just edited my
  // profile in another tab" case). For /channel/:id we use USER_QUERY.
  const meRes = useQuery(ME_QUERY, { skip: !ownView });
  const userRes = useQuery(USER_QUERY, {
    variables: { id: params.id },
    skip: ownView,
  });

  const profile = ownView ? meRes.data?.me : userRes.data?.user;
  const loading = ownView ? meRes.loading : userRes.loading;
  const error = ownView ? meRes.error : userRes.error;

  const videosRes = useQuery(CHANNEL_VIDEOS, {
    variables: { creatorId: profile?.id },
    skip: !profile?.id,
    fetchPolicy: "cache-and-network",
  });

  const playlistsRes = useQuery(CHANNEL_PLAYLISTS, {
    variables: { ownerId: profile?.id },
    skip: !profile?.id,
    fetchPolicy: "cache-and-network",
  });

  if (loading && !profile) return <div className="empty">Loading profile…</div>;
  if (error) return <div className="empty">Failed to load — {error.message}</div>;
  if (!profile) return <div className="empty">User not found.</div>;

  const isMine = ownView || meUser?.id === profile.id;
  const videos = videosRes.data?.videosByCreator || [];
  const playlists = playlistsRes.data?.playlistsByOwner || [];

  return (
    <div className="profile-page">
      {/* Banner — only shown if the user has a real channel */}
      {profile.hasChannel && profile.channelBanner && (
        <div
          className="profile-banner"
          style={{ backgroundImage: `url(${profile.channelBanner})` }}
          aria-label="Channel banner"
        />
      )}

      <ProfileHeader
        profile={profile}
        isMine={isMine}
        meUser={meUser}
        videoCount={videos.length}
      />

      {/* Playlists section — only if the channel has any */}
      {playlists.length > 0 && (
        <section style={{ marginTop: 32 }}>
          <div className="profile-section-head">
            <h2 style={{ margin: 0 }}>Playlists</h2>
            {isMine && (
              <Link to="/me/playlists" className="btn btn-ghost btn-sm">
                Manage
              </Link>
            )}
          </div>
          <div className="playlist-strip">
            {playlists.map((p) => (
              <Link key={p.id} to={`/playlist/${p.id}`} className="playlist-strip-card">
                <div className="playlist-strip-thumb">
                  {p.thumbnailUrl ? (
                    <img src={p.thumbnailUrl} alt="" />
                  ) : (
                    <div className="playlist-strip-thumb-empty">🎞️</div>
                  )}
                  <div className="playlist-strip-overlay">
                    ≣ {p.videoCount}
                  </div>
                </div>
                <div className="playlist-strip-title">{p.title}</div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section style={{ marginTop: 32 }}>
        <h2 style={{ margin: "0 0 16px" }}>
          {isMine ? "Your public videos" : "Videos"}
        </h2>
        {videosRes.loading && !videos.length ? (
          <div className="empty">Loading videos…</div>
        ) : videos.length === 0 ? (
          <div className="empty">
            {isMine ? (
              <>No public videos yet — head over to <Link to="/upload" style={{ color: "var(--accent)" }}>Upload</Link>.</>
            ) : (
              "This creator hasn't published anything yet."
            )}
          </div>
        ) : (
          <div className="feed-grid">
            {videos.map((v) => (
              <Link key={v.id} to={`/watch/${v.id}`} className="video-card">
                <div className="thumb">
                  {v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" />}
                  {!!v.durationSeconds && (
                    <div className="duration">{formatDuration(v.durationSeconds)}</div>
                  )}
                </div>
                <div className="body">
                  <h3>{v.title}</h3>
                  <div className="meta">
                    {v.views.toLocaleString()} views · {timeAgo(v.createdAt)}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ProfileHeader({ profile, isMine, meUser, videoCount }) {
  const [subscribe, { loading: subLoading }] = useMutation(SUBSCRIBE);
  const [isSubscribed, setIsSubscribed] = React.useState(
    () => meUser?.subscriptions?.includes(profile.id) || false
  );

  // Keep in sync if meUser changes (e.g. another tab)
  React.useEffect(() => {
    setIsSubscribed(meUser?.subscriptions?.includes(profile.id) || false);
  }, [meUser?.subscriptions, profile.id]);

  async function handleSubscribe() {
    try {
      const res = await subscribe({ variables: { id: profile.id } });
      const { subscribed, subscriptions } = res.data.subscribe;
      setIsSubscribed(subscribed);
      // Persist to local auth so other components reflect the change
      const stored = JSON.parse(localStorage.getItem("streamly.user") || "{}");
      stored.subscriptions = subscriptions;
      localStorage.setItem("streamly.user", JSON.stringify(stored));
      window.dispatchEvent(new StorageEvent("storage", { key: "streamly.user", newValue: JSON.stringify(stored) }));
    } catch (e) { /* silent */ }
  }

  const initials = (profile.channelName || profile.username || "?").slice(0, 2).toUpperCase();
  const displayName = profile.channelName || profile.username;
  const hasChannel = profile.hasChannel;

  return (
    <header className="profile-header">
      <div
        className="profile-avatar"
        style={profile.avatarUrl ? { backgroundImage: `url(${profile.avatarUrl})` } : undefined}
      >
        {!profile.avatarUrl && <span>{initials}</span>}
      </div>

      <div className="profile-meta">
        <div className="profile-handle">
          <h1>{displayName}</h1>
          <span className={`role-badge role-${profile.role}`}>{profile.role}</span>
        </div>
        {profile.channelName && (
          <div className="profile-username-line">@{profile.username}</div>
        )}

        <div className="profile-stats">
          {profile.email && <span>📧 {profile.email}</span>}
          <span>📹 {videoCount} public video{videoCount === 1 ? "" : "s"}</span>
          <span>👥 {profile.subscriptions?.length || 0} following</span>
          <span>📅 Joined {new Date(profile.createdAt).toLocaleDateString()}</span>
        </div>

        <p className="profile-bio">
          {profile.bio || <em style={{ color: "var(--text-mute)" }}>No bio yet.</em>}
        </p>

        <div className="profile-actions">
          {isMine ? (
            <>
              {hasChannel ? (
                <Link to="/me/create-channel" className="btn btn-primary">
                  ✏️ Edit channel
                </Link>
              ) : (
                <Link to="/me/create-channel" className="btn btn-primary">
                  ✨ Create your channel
                </Link>
              )}
              <Link to="/me/edit" className="btn">⚙️ Settings</Link>
              {(profile.role === "creator" || profile.role === "admin") && (
                <Link to="/me/videos" className="btn">📂 My videos</Link>
              )}
              <Link to="/me/playlists" className="btn">🎞️ My playlists</Link>
            </>
          ) : meUser ? (
            <button
              className={`btn ${isSubscribed ? "" : "btn-primary"}`}
              onClick={handleSubscribe}
              disabled={subLoading}
            >
              {isSubscribed ? "✓ Subscribed" : "Subscribe"}
            </button>
          ) : (
            <Link to="/auth" className="btn btn-primary">Sign in to subscribe</Link>
          )}
        </div>
      </div>
    </header>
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
