import React, { Suspense, lazy, useState, useCallback, useRef, useEffect } from "react";
import { useParams, Link, useSearchParams, useNavigate } from "react-router-dom";
import { gql, useQuery, useMutation } from "@apollo/client";
import { useAuth } from "../auth";
import SaveToPlaylistMenu from "../components/SaveToPlaylistMenu";
import AdPlayer from "../components/AdPlayer";

const VideoPlayerMF = lazy(() => import("mf_video_player/VideoPlayer"));
const CommentsMF = lazy(() => import("mf_comments/Comments"));
const RecommendationsMF = lazy(() => import("mf_recommendations/Recommendations"));

const VIDEO_QUERY = gql`
  query Video($id: ID!) {
    video(id: $id) {
      id
      title
      description
      creatorId
      creatorUsername
      hlsManifest
      thumbnailUrl
      durationSeconds
      views
      likes
      dislikes
      myReaction
      category
      createdAt
    }
  }
`;

const CREATOR_ADS_QUERY = gql`
  query CreatorAds($id: ID!) {
    user(id: $id) {
      id
      adsEnabled
    }
  }
`;

const IS_PREMIUM = gql`
  query IsPremium { isPremium }
`;

const PLAYLIST_QUERY = gql`
  query WatchPlaylist($id: ID!) {
    playlist(id: $id) {
      id title ownerId ownerUsername videoCount visibility
      videoIds
      videos {
        id title creatorUsername thumbnailUrl durationSeconds
      }
    }
  }
`;

const RECORD_VIEW = gql`
  mutation Record($id: ID!) { recordView(videoId: $id) }
`;

const TOGGLE_REACTION = gql`
  mutation ToggleReaction($id: ID!, $kind: Reaction!) {
    toggleReaction(videoId: $id, kind: $kind) {
      active
      likeCount
      dislikeCount
    }
  }
`;

const SUBSCRIBE = gql`
  mutation Sub($id: ID!) {
    subscribe(creatorId: $id) { subscribed subscriptions }
  }
`;

export default function WatchPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const nav = useNavigate();

  // Playlist context — pulled from `?list=<id>&i=<index>` (0-based).
  // When present we (a) load the playlist, (b) show a queue panel in
  // the right column, and (c) auto-advance on video end.
  const listId = params.get("list");
  const indexParam = parseInt(params.get("i") || "0", 10);
  const listIndex = Number.isFinite(indexParam) ? indexParam : 0;

  const { data, loading, error } = useQuery(VIDEO_QUERY, { variables: { id } });
  const playlistRes = useQuery(PLAYLIST_QUERY, {
    variables: { id: listId },
    skip: !listId,
    fetchPolicy: "cache-and-network",
  });
  const premiumRes = useQuery(IS_PREMIUM, { skip: !user, fetchPolicy: "cache-first" });
  const isPremium = premiumRes.data?.isPremium || false;

  // Fetch creator's adsEnabled flag — ads only show if the creator opted in.
  const creatorId = data?.video?.creatorId;
  const creatorAdsRes = useQuery(CREATOR_ADS_QUERY, {
    variables: { id: creatorId },
    skip: !creatorId,
    fetchPolicy: "cache-first",
  });
  const creatorAdsEnabled = creatorAdsRes.data?.user?.adsEnabled ?? false;

  const [recordView] = useMutation(RECORD_VIEW);
  const [toggleReaction, reactState] = useMutation(TOGGLE_REACTION);
  const [subscribe, { loading: subLoading }] = useMutation(SUBSCRIBE);
  const [subscribed, setSubscribed] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);

  // ---------- Ad state ----------
  // Pre-roll: blocks the player until the ad finishes / is skipped.
  // Mid-roll: fires once at the midpoint of videos ≥ 3 min.
  const [preRollDone, setPreRollDone] = useState(false);
  const [showMidRoll, setShowMidRoll] = useState(false);
  const [midRollDone, setMidRollDone] = useState(false);
  const midRollFired = useRef(false);
  const videoElRef = useRef(null);

  // Reset ad state whenever the video route changes.
  useEffect(() => {
    setPreRollDone(false);
    setShowMidRoll(false);
    setMidRollDone(false);
    midRollFired.current = false;
  }, [id]);

  // Ads show only when: viewer is NOT premium AND creator has opted-in to ads.
  const showAds = !isPremium && creatorAdsEnabled;

  // Pre-roll is done when premium or once the ad finishes.
  const preRollComplete = !showAds || preRollDone;

  // Mid-roll trigger: halfway through a video ≥ 180s.
  const handleTimeUpdate = useCallback(() => {
    if (!showAds || midRollFired.current || midRollDone) return;
    const video = videoElRef.current;
    if (!video || !data?.video) return;
    const dur = data.video.durationSeconds || 0;
    if (dur < 180) return;                          // skip for short videos
    const midpoint = dur / 2;
    if (video.currentTime >= midpoint) {
      midRollFired.current = true;
      video.pause();
      setShowMidRoll(true);
    }
  }, [showAds, midRollDone, data?.video]);

  // Attach timeupdate listener to the underlying <video> element.
  useEffect(() => {
    if (!preRollComplete) return;
    // Wait a tick so the player mounts. We probe the DOM for the
    // <video> inside the player wrapper.
    const t = setTimeout(() => {
      const el = document.querySelector(".watch-grid video");
      if (el) {
        videoElRef.current = el;
        el.addEventListener("timeupdate", handleTimeUpdate);
      }
    }, 500);
    return () => {
      clearTimeout(t);
      if (videoElRef.current) {
        videoElRef.current.removeEventListener("timeupdate", handleTimeUpdate);
      }
    };
  }, [preRollComplete, handleTimeUpdate]);

  // Sync subscribed state from the local user object when video loads
  React.useEffect(() => {
    if (user?.subscriptions && data?.video?.creatorId) {
      setSubscribed(user.subscriptions.includes(data.video.creatorId));
    }
  }, [user?.subscriptions, data?.video?.creatorId]);

  async function handleSubscribe() {
    if (!data?.video?.creatorId) return;
    try {
      const res = await subscribe({ variables: { id: data.video.creatorId } });
      const { subscribed: isSub, subscriptions } = res.data.subscribe;
      setSubscribed(isSub);
      // Update local auth state so other components reflect the change
      const stored = JSON.parse(localStorage.getItem("streamly.user") || "{}");
      stored.subscriptions = subscriptions;
      localStorage.setItem("streamly.user", JSON.stringify(stored));
      window.dispatchEvent(new StorageEvent("storage", { key: "streamly.user", newValue: JSON.stringify(stored) }));
    } catch (e) { /* silent */ }
  }

  React.useEffect(() => {
    if (data?.video?.id) recordView({ variables: { id: data.video.id } }).catch(() => {});
  }, [data?.video?.id, recordView]);

  // Close any open Save menu when the route changes (e.g. playlist
  // advance) so it doesn't linger across videos.
  React.useEffect(() => {
    setSaveOpen(false);
  }, [id]);

  if (loading) return <div className="empty">Loading video…</div>;
  if (error || !data?.video) return <div className="empty">Video not found.</div>;

  const v = data.video;
  const playlist = playlistRes.data?.playlist;
  const playlistVideos = playlist?.videos || [];
  const inPlaylist = !!playlist;
  const nextItem = inPlaylist ? playlistVideos[listIndex + 1] : null;

  function goNext() {
    if (!nextItem) return;
    nav(`/watch/${nextItem.id}?list=${playlist.id}&i=${listIndex + 1}`);
  }

  // Prefer the freshest counts the server has just told us, falling
  // back to the cached video doc when the user hasn't reacted yet.
  const latest = reactState.data?.toggleReaction;
  const likeCount = latest?.likeCount ?? v.likes;
  const dislikeCount = latest?.dislikeCount ?? v.dislikes;
  const active = latest ? latest.active : v.myReaction;
  const isLiked = active === "like";
  const isDisliked = active === "dislike";

  function react(kind) {
    if (!user) return;

    // Predict the post-click state for an instant UI flip. The server
    // is authoritative — if it disagrees, Apollo replaces the optimistic
    // value when the real response arrives a few ms later.
    let nextActive;
    let nextLikes = likeCount;
    let nextDislikes = dislikeCount;

    if (kind === "like") {
      if (isLiked) {
        nextActive = null;
        nextLikes -= 1;
      } else {
        nextActive = "like";
        nextLikes += 1;
        if (isDisliked) nextDislikes -= 1;
      }
    } else {
      if (isDisliked) {
        nextActive = null;
        nextDislikes -= 1;
      } else {
        nextActive = "dislike";
        nextDislikes += 1;
        if (isLiked) nextLikes -= 1;
      }
    }

    toggleReaction({
      variables: { id: v.id, kind },
      optimisticResponse: {
        toggleReaction: {
          __typename: "ReactionPayload",
          active: nextActive,
          likeCount: Math.max(0, nextLikes),
          dislikeCount: Math.max(0, nextDislikes),
        },
      },
    });
  }

  return (
    <div className="watch-grid">
      <div>
        {/* Playlist breadcrumb banner — only when watching inside a queue */}
        {inPlaylist && (
          <div className="watch-list-banner">
            <div>
              <div className="watch-list-banner-label">Playing from playlist</div>
              <Link to={`/playlist/${playlist.id}`} className="watch-list-banner-title">
                {playlist.title}
              </Link>
            </div>
            <div className="watch-list-banner-meta">
              {listIndex + 1} / {playlistVideos.length}
              {nextItem && (
                <button className="btn btn-sm" onClick={goNext} title="Skip to next">
                  Next ▶
                </button>
              )}
            </div>
          </div>
        )}

        <div className="watch-player-wrapper">
          {/* Pre-roll ad — blocks the player until done */}
          {showAds && !preRollDone && (
            <AdPlayer
              position="pre_roll"
              videoId={v.id}
              videoCategory={v.category}
              onAdComplete={() => setPreRollDone(true)}
              onAdSkip={() => setPreRollDone(true)}
            />
          )}

          {/* Mid-roll ad — overlays the paused player */}
          {showAds && showMidRoll && !midRollDone && (
            <AdPlayer
              position="mid_roll"
              videoId={v.id}
              videoCategory={v.category}
              onAdComplete={() => {
                setShowMidRoll(false);
                setMidRollDone(true);
                videoElRef.current?.play();
              }}
              onAdSkip={() => {
                setShowMidRoll(false);
                setMidRollDone(true);
                videoElRef.current?.play();
              }}
            />
          )}

          {/* Actual video player — hidden behind pre-roll overlay until ad completes */}
          <Suspense fallback={<div className="thumb skeleton" style={{ aspectRatio: "16/9" }} />}>
            <VideoPlayerMF
              src={v.hlsManifest || null}
              poster={v.thumbnailUrl || null}
              autoPlay={preRollComplete && (inPlaylist && listIndex > 0)}
              onEnded={inPlaylist ? goNext : undefined}
            />
          </Suspense>
        </div>

        <h1 className="watch-title">{v.title}</h1>
        <div className="watch-meta">
          <Link to={`/channel/${v.creatorId}`} style={{ color: "var(--text)", fontWeight: 600 }}>
            @{v.creatorUsername}
          </Link>
          {" · "}{v.views.toLocaleString()} views
        </div>

        <div style={{ display: "flex", gap: 12, marginBottom: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div className="reaction-group" role="group" aria-label="Reactions">
            <button
              type="button"
              className={`reaction-btn ${isLiked ? "is-active" : ""}`}
              disabled={!user || reactState.loading}
              onClick={() => react("like")}
              aria-pressed={isLiked}
              title={user ? (isLiked ? "Remove like" : "Like") : "Sign in to react"}
            >
              <span className="reaction-icon">{isLiked ? "👍" : "👍🏻"}</span>
              <span className="reaction-count">{likeCount.toLocaleString()}</span>
            </button>
            <span className="reaction-divider" aria-hidden="true" />
            <button
              type="button"
              className={`reaction-btn ${isDisliked ? "is-active is-dislike" : ""}`}
              disabled={!user || reactState.loading}
              onClick={() => react("dislike")}
              aria-pressed={isDisliked}
              title={user ? (isDisliked ? "Remove dislike" : "Dislike") : "Sign in to react"}
            >
              <span className="reaction-icon">{isDisliked ? "👎" : "👎🏻"}</span>
              <span className="reaction-count">{dislikeCount.toLocaleString()}</span>
            </button>
          </div>

          {/* Save-to-playlist — anchored popover */}
          <div className="save-anchor">
            <button
              type="button"
              className="btn"
              onClick={() => setSaveOpen((x) => !x)}
              title={user ? "Save to playlist" : "Sign in to save"}
              aria-expanded={saveOpen}
            >
              ＋ Save
            </button>
            {saveOpen && (
              <SaveToPlaylistMenu videoId={v.id} onClose={() => setSaveOpen(false)} />
            )}
          </div>

          {user && user.id !== v.creatorId && (
            <button
              className={`btn ${subscribed ? "" : "btn-primary"}`}
              onClick={handleSubscribe}
              disabled={subLoading}
            >
              {subscribed ? "✓ Subscribed" : "Subscribe"}
            </button>
          )}
        </div>

        <div
          style={{
            background: "var(--bg-elev)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: 16,
            marginBottom: 24,
            whiteSpace: "pre-wrap",
          }}
        >
          {v.description || <em>No description.</em>}
        </div>

        <Suspense fallback={null}>
          <CommentsMF videoId={v.id} />
        </Suspense>
      </div>

      <aside>
        {inPlaylist ? (
          <PlaylistQueue
            playlist={playlist}
            videos={playlistVideos}
            currentIndex={listIndex}
            currentVideoId={v.id}
          />
        ) : (
          <>
            <h3 style={{ marginTop: 0 }}>Up next</h3>
            <Suspense fallback={null}>
              <RecommendationsMF mode="trending" compact />
            </Suspense>
          </>
        )}
      </aside>
    </div>
  );
}

/**
 * Right-rail "queue" panel for the watch page when we're in playlist
 * mode. Highlights the current item and shows the surrounding context
 * with clickable rows. Lives in this file (instead of a component
 * folder) because it's tightly coupled to the watch-page layout.
 */
function PlaylistQueue({ playlist, videos, currentIndex, currentVideoId }) {
  return (
    <div className="watch-queue">
      <div className="watch-queue-head">
        <div>
          <div className="watch-queue-eyebrow">Playlist</div>
          <Link to={`/playlist/${playlist.id}`} className="watch-queue-title">
            {playlist.title}
          </Link>
          <div className="watch-queue-sub">
            {currentIndex + 1} / {videos.length} · @{playlist.ownerUsername}
          </div>
        </div>
      </div>
      <ol className="watch-queue-list">
        {videos.map((v, i) => {
          const isCurrent = v.id === currentVideoId;
          return (
            <li key={v.id} className={`watch-queue-row ${isCurrent ? "is-current" : ""}`}>
              <div className="watch-queue-index">{isCurrent ? "▶" : i + 1}</div>
              <Link
                to={`/watch/${v.id}?list=${playlist.id}&i=${i}`}
                className="watch-queue-link"
              >
                <div className="watch-queue-thumb">
                  {v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" />}
                  {!!v.durationSeconds && (
                    <div className="duration">{formatDuration(v.durationSeconds)}</div>
                  )}
                </div>
                <div className="watch-queue-meta">
                  <h4>{v.title}</h4>
                  <div>@{v.creatorUsername}</div>
                </div>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function formatDuration(s) {
  if (!s || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}
