import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { gql, useMutation, useQuery } from "@apollo/client";

import { useAuth } from "../auth";

const ShortPlayer = lazy(() => import("../components/ShortPlayer"));

/**
 * Vertical Shorts feed — TikTok-style swiper backed by the
 * `shorts(limit, cursor)` GraphQL query.
 *
 * UX:
 *   - Each short fills the viewport (under the topbar).
 *   - The currently-visible card autoplays; off-screen cards pause.
 *   - Scroll-snap on the container makes one-card-per-swipe feel
 *     native on touch and snappy with mouse wheel / keyboard.
 *   - Side rail carries like / dislike / comment / share actions.
 *   - Infinite scroll: once the user reaches the last loaded card we
 *     pull the next page via Apollo `fetchMore`.
 *
 * URL contract:
 *   /shorts            → start at the newest short
 *   /shorts/<videoId>  → deep-link to a specific short (it'll scroll
 *                        into view on mount and become the active card)
 */
const SHORTS_QUERY = gql`
  query Shorts($limit: Int!, $cursor: String) {
    shorts(limit: $limit, cursor: $cursor) {
      items {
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
        createdAt
      }
      nextCursor
    }
  }
`;

const SHORT_QUERY = gql`
  query Short($id: ID!) {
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
      createdAt
      isShort
    }
  }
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

const RECORD_VIEW = gql`
  mutation Record($id: ID!) { recordView(videoId: $id) }
`;

const PAGE_SIZE = 10;

export default function ShortsPage() {
  const { id: deepLinkId } = useParams();
  const nav = useNavigate();

  // 1. Pull the deep-linked short (if any) so we can prepend it.
  const { data: pinnedData } = useQuery(SHORT_QUERY, {
    variables: { id: deepLinkId },
    skip: !deepLinkId,
  });

  // 2. Pull the rest of the feed.
  const { data, loading, error, fetchMore } = useQuery(SHORTS_QUERY, {
    variables: { limit: PAGE_SIZE, cursor: null },
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: true,
  });

  // Merge: deep-linked short first, dedupe by id, then the paged feed.
  const items = useMemo(() => {
    const feed = data?.shorts?.items || [];
    const pinned = pinnedData?.video;
    if (!pinned) return feed;
    return [pinned, ...feed.filter((v) => v.id !== pinned.id)];
  }, [data, pinnedData]);

  const nextCursor = data?.shorts?.nextCursor || null;
  const [loadingMore, setLoadingMore] = useState(false);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      await fetchMore({
        variables: { limit: PAGE_SIZE, cursor: nextCursor },
        updateQuery: (prev, { fetchMoreResult }) => {
          if (!fetchMoreResult) return prev;
          // Dedupe by id — paged results never overlap but the deep-
          // link prepend can collide with the first page once we
          // scroll past it, so be defensive.
          const seen = new Set(prev.shorts.items.map((v) => v.id));
          const merged = [
            ...prev.shorts.items,
            ...fetchMoreResult.shorts.items.filter((v) => !seen.has(v.id)),
          ];
          return {
            shorts: {
              __typename: prev.shorts.__typename,
              items: merged,
              nextCursor: fetchMoreResult.shorts.nextCursor,
            },
          };
        },
      });
    } finally {
      setLoadingMore(false);
    }
  }, [fetchMore, nextCursor, loadingMore]);

  // ---------- viewport + active card tracking ----------
  const containerRef = useRef(null);
  const cardRefs = useRef([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [globalMuted, setGlobalMuted] = useState(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // Pick the most-visible card as the active one.
        let best = null;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          if (!best || e.intersectionRatio > best.intersectionRatio) best = e;
        }
        if (best) {
          const idx = Number(best.target.dataset.index);
          if (!Number.isNaN(idx)) setActiveIndex(idx);
        }
      },
      { root: container, threshold: [0.5, 0.75, 0.95] }
    );

    cardRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, [items.length]);

  // Trigger infinite-scroll load when the user reaches the last 3
  // cards. We trigger early so the next page lands before the user
  // hits the bottom of what's already rendered.
  useEffect(() => {
    if (items.length === 0) return;
    if (activeIndex >= items.length - 3) loadMore();
  }, [activeIndex, items.length, loadMore]);

  // Update the URL bar (without re-rendering) when the active card
  // changes, so refresh + share-link both deep-link correctly.
  useEffect(() => {
    const v = items[activeIndex];
    if (!v) return;
    const target = `/shorts/${v.id}`;
    if (window.location.pathname !== target) {
      window.history.replaceState(null, "", target);
    }
  }, [activeIndex, items]);

  // If a deep-link was supplied, scroll to it after first render so it
  // becomes the active card. We do this once: subsequent navigation
  // via the deck stays in sync via the history.replaceState above.
  const didDeepLinkScroll = useRef(false);
  useEffect(() => {
    if (didDeepLinkScroll.current || !deepLinkId || items.length === 0) return;
    const idx = items.findIndex((v) => v.id === deepLinkId);
    if (idx >= 0 && cardRefs.current[idx]) {
      cardRefs.current[idx].scrollIntoView({ behavior: "auto" });
      setActiveIndex(idx);
      didDeepLinkScroll.current = true;
    }
  }, [deepLinkId, items]);

  // ---------- keyboard navigation ----------
  useEffect(() => {
    function onKey(e) {
      if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === "j") {
        e.preventDefault();
        const next = cardRefs.current[activeIndex + 1];
        if (next) next.scrollIntoView({ behavior: "smooth" });
      } else if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "k") {
        e.preventDefault();
        const prev = cardRefs.current[activeIndex - 1];
        if (prev) prev.scrollIntoView({ behavior: "smooth" });
      } else if (e.key === "m") {
        setGlobalMuted((m) => !m);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeIndex]);

  // ---------- empty / loading / error states ----------
  if (loading && items.length === 0) {
    return (
      <div className="shorts-empty">
        <div className="spinner" />
        <p>Loading shorts…</p>
      </div>
    );
  }
  if (error && items.length === 0) {
    return (
      <div className="shorts-empty">
        <p>Couldn't load shorts: {error.message}</p>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className="shorts-empty">
        <h2>No shorts yet</h2>
        <p>
          Upload a video under 60 seconds (or tick the “Short” box on the
          upload form) to start the Shorts feed.
        </p>
        <button className="btn btn-primary" onClick={() => nav("/upload")}>
          Upload a Short
        </button>
      </div>
    );
  }

  return (
    <div className="shorts-deck" ref={containerRef}>
      {items.map((v, i) => (
        <ShortCard
          key={v.id}
          short={v}
          index={i}
          isActive={i === activeIndex}
          muted={globalMuted}
          onToggleMute={() => setGlobalMuted((m) => !m)}
          registerRef={(el) => (cardRefs.current[i] = el)}
        />
      ))}
      {loadingMore && (
        <div className="shorts-loadmore">
          <div className="spinner" />
        </div>
      )}
      {!nextCursor && items.length > 1 && (
        <div className="shorts-end">You're all caught up · scroll up to rewatch</div>
      )}
    </div>
  );
}

/**
 * A single full-bleed Short card. Owns its own view-count emission and
 * reaction state, but delegates playback to <ShortPlayer> so we can
 * keep the HLS / autoplay / mute logic in one place.
 */
function ShortCard({ short: v, index, isActive, muted, onToggleMute, registerRef }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const [toggleReaction, reactState] = useMutation(TOGGLE_REACTION);
  const [recordView] = useMutation(RECORD_VIEW);
  const [showHeart, setShowHeart] = useState(false);
  const viewedRef = useRef(false);

  // Fire the view event exactly once per card, the first time it
  // becomes the active card. This mirrors the watch-page behaviour
  // without spamming a view on every fast scroll-through.
  useEffect(() => {
    if (isActive && !viewedRef.current) {
      viewedRef.current = true;
      recordView({ variables: { id: v.id } }).catch(() => {});
    }
  }, [isActive, v.id, recordView]);

  const latest = reactState.data?.toggleReaction;
  const likeCount = latest?.likeCount ?? v.likes;
  const dislikeCount = latest?.dislikeCount ?? v.dislikes;
  const active = latest ? latest.active : v.myReaction;
  const isLiked = active === "like";
  const isDisliked = active === "dislike";

  const react = useCallback(
    (kind) => {
      if (!user) {
        nav("/auth");
        return;
      }
      let nextActive;
      let nextLikes = likeCount;
      let nextDislikes = dislikeCount;
      if (kind === "like") {
        if (isLiked) { nextActive = null; nextLikes -= 1; }
        else { nextActive = "like"; nextLikes += 1; if (isDisliked) nextDislikes -= 1; }
      } else {
        if (isDisliked) { nextActive = null; nextDislikes -= 1; }
        else { nextActive = "dislike"; nextDislikes += 1; if (isLiked) nextLikes -= 1; }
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
    },
    [user, nav, isLiked, isDisliked, likeCount, dislikeCount, toggleReaction, v.id]
  );

  // Double-tap to like (TikTok / IG Reels convention). The heart pop
  // is decorative; the real state is owned by the reaction mutation.
  const lastTap = useRef(0);
  function onDoubleTap() {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      if (!isLiked) react("like");
      setShowHeart(true);
      setTimeout(() => setShowHeart(false), 700);
    }
    lastTap.current = now;
  }

  function share() {
    const url = `${window.location.origin}/shorts/${v.id}`;
    if (navigator.share) {
      navigator.share({ title: v.title, url }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(url).then(
        () => alert("Link copied"),
        () => prompt("Copy link:", url)
      );
    }
  }

  return (
    <section
      className="short-card"
      data-index={index}
      ref={registerRef}
      aria-label={`Short ${index + 1}: ${v.title}`}
    >
      <div className="short-stage" onClick={onDoubleTap}>
        <Suspense fallback={<div className="short-poster" style={{ backgroundImage: v.thumbnailUrl ? `url(${v.thumbnailUrl})` : undefined }} />}>
          <ShortPlayer
            src={v.hlsManifest}
            poster={v.thumbnailUrl}
            active={isActive}
            muted={muted}
            onToggleMute={onToggleMute}
          />
        </Suspense>

        {showHeart && <div className="short-heart-pop" aria-hidden>❤️</div>}

        {/* Bottom-left text overlay */}
        <div className="short-info">
          <Link to={`/channel/${v.creatorId}`} className="short-creator">
            <span className="short-avatar">{(v.creatorUsername || "?")[0].toUpperCase()}</span>
            <span>@{v.creatorUsername}</span>
          </Link>
          <h3 className="short-title">{v.title}</h3>
          {v.description && (
            <p className="short-desc">{v.description.slice(0, 140)}{v.description.length > 140 ? "…" : ""}</p>
          )}
          <div className="short-meta">
            {v.views.toLocaleString()} views · {timeAgo(v.createdAt)}
          </div>
        </div>

        {/* Right-rail actions */}
        <aside className="short-actions">
          <ActionButton
            label={likeCount.toLocaleString()}
            icon={isLiked ? "❤️" : "🤍"}
            pressed={isLiked}
            onClick={() => react("like")}
            disabled={reactState.loading}
            title={user ? (isLiked ? "Remove like" : "Like") : "Sign in to like"}
          />
          <ActionButton
            label={dislikeCount.toLocaleString()}
            icon="👎"
            pressed={isDisliked}
            onClick={() => react("dislike")}
            disabled={reactState.loading}
            title={user ? (isDisliked ? "Remove dislike" : "Dislike") : "Sign in to dislike"}
          />
          <ActionButton
            label="Watch"
            icon="🎞️"
            onClick={() => nav(`/watch/${v.id}`)}
            title="Open in full watch page"
          />
          <ActionButton
            label="Share"
            icon="↗"
            onClick={share}
            title="Share this Short"
          />
          <ActionButton
            label={muted ? "Unmute" : "Mute"}
            icon={muted ? "🔇" : "🔊"}
            onClick={onToggleMute}
            title={muted ? "Unmute (M)" : "Mute (M)"}
          />
        </aside>
      </div>
    </section>
  );
}

function ActionButton({ label, icon, onClick, pressed, disabled, title }) {
  return (
    <button
      type="button"
      className={`short-action ${pressed ? "is-pressed" : ""}`}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      disabled={disabled}
      aria-pressed={pressed || undefined}
      title={title}
    >
      <span className="short-action-icon" aria-hidden>{icon}</span>
      <span className="short-action-label">{label}</span>
    </button>
  );
}

function timeAgo(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
