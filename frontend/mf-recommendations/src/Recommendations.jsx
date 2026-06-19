import React from "react";
import { gql, useQuery } from "@apollo/client";
import { Link } from "react-router-dom";

/**
 * Recommendations grid.
 *
 * Modes:
 *   - "latest":       queries videos() — the ground-truth feed straight
 *                     from the video service. Used by the home page so
 *                     freshly uploaded videos appear immediately, even
 *                     before the recommendation read-model has caught up.
 *   - "personalized": queries the gateway's personalized() resolver,
 *                     which proxies the recommendation service's
 *                     per-user feed.
 *   - "trending":     queries trending() — global popularity.
 *
 * The `compact` prop is used in the watch-page sidebar to render a
 * smaller list-style layout instead of the full grid.
 *
 * When the API returns no results (fresh install, nothing transcoded yet)
 * we fall back to a curated set of DEMO_ITEMS so the UI doesn't look
 * broken. Demo cards are visually marked and are intentionally
 * non-clickable.
 */
const TRENDING = gql`
  query Trending($limit: Int!) {
    trending(limit: $limit) {
      id title creatorUsername thumbnailUrl durationSeconds views createdAt
    }
  }
`;
const PERSONALIZED = gql`
  query Personal($limit: Int!) {
    personalized(limit: $limit) {
      id title creatorUsername thumbnailUrl durationSeconds views createdAt
    }
  }
`;
const LATEST = gql`
  query Latest($limit: Int!) {
    videos(limit: $limit) {
      items {
        id title creatorUsername thumbnailUrl durationSeconds views createdAt
      }
    }
  }
`;

const QUERIES_BY_MODE = {
  trending: TRENDING,
  personalized: PERSONALIZED,
  latest: LATEST,
};

/** Pulls the array of videos out of whichever resolver the mode used. */
function selectItems(mode, data) {
  if (!data) return [];
  if (mode === "latest") return data.videos?.items || [];
  if (mode === "trending") return data.trending || [];
  return data.personalized || [];
}

// -----------------------------------------------------------------------
// Demo fallback items — shown when the real feed is empty so the page
// still has something to look at on a fresh install. Each one is keyed
// by `_isDemo` so the renderer can disable navigation and show a badge.
// Thumbnails are pure CSS gradients (no external requests).
// -----------------------------------------------------------------------
const DEMO_GRADIENTS = [
  "linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #ec4899 100%)",
  "linear-gradient(135deg, #0ea5e9 0%, #06b6d4 50%, #14b8a6 100%)",
  "linear-gradient(135deg, #f59e0b 0%, #ef4444 50%, #ec4899 100%)",
  "linear-gradient(135deg, #10b981 0%, #14b8a6 50%, #06b6d4 100%)",
  "linear-gradient(135deg, #8b5cf6 0%, #6366f1 50%, #0ea5e9 100%)",
  "linear-gradient(135deg, #f43f5e 0%, #f59e0b 50%, #facc15 100%)",
  "linear-gradient(135deg, #1e293b 0%, #475569 50%, #64748b 100%)",
  "linear-gradient(135deg, #7c3aed 0%, #db2777 50%, #f43f5e 100%)",
];

const DEMO_ITEMS = [
  { id: "demo-1", title: "Welcome to the platform — start here",                creatorUsername: "streamteam",   durationSeconds: 184,  views:    1240, ageMin: 12 },
  { id: "demo-2", title: "Building scalable streaming with Kafka & HLS",        creatorUsername: "platform_eng", durationSeconds: 902,  views:   58320, ageMin: 60 * 4 },
  { id: "demo-3", title: "How adaptive bitrate keeps playback smooth",          creatorUsername: "videolab",     durationSeconds: 612,  views:   12077, ageMin: 60 * 24 },
  { id: "demo-4", title: "Lo-fi beats to code microservices to",                creatorUsername: "ambient.fm",   durationSeconds: 3624, views:  204815, ageMin: 60 * 24 * 3 },
  { id: "demo-5", title: "GraphQL gateway query-limiter deep dive",             creatorUsername: "api_arch",     durationSeconds: 1408, views:    8421, ageMin: 60 * 24 * 7 },
  { id: "demo-6", title: "From upload to playback in under 30 seconds",         creatorUsername: "devrel",       durationSeconds: 296,  views:   45120, ageMin: 60 * 24 * 2 },
  { id: "demo-7", title: "Module Federation + React in 2026",                   creatorUsername: "frontend_now", durationSeconds: 754,  views:   18933, ageMin: 60 * 24 * 5 },
  { id: "demo-8", title: "Why your edge cache matters more than your origin",   creatorUsername: "cdn_corner",   durationSeconds: 1093, views:   31245, ageMin: 60 * 24 * 14 },
];

function demoFeed(limit) {
  const now = Date.now();
  return DEMO_ITEMS.slice(0, limit).map((d, i) => ({
    ...d,
    _isDemo: true,
    _gradient: DEMO_GRADIENTS[i % DEMO_GRADIENTS.length],
    thumbnailUrl: null,
    createdAt: new Date(now - d.ageMin * 60 * 1000).toISOString(),
  }));
}

export default function Recommendations({ mode = "personalized", compact = false }) {
  const limit = compact ? 8 : 24;
  const query = QUERIES_BY_MODE[mode] || PERSONALIZED;

  // The "latest" feed is the only one we actively poll: it's the home
  // page after-upload view, so we want a freshly transcoded video to
  // pop in within a few seconds without the user mashing F5.
  const { data, loading, error } = useQuery(query, {
    variables: { limit },
    pollInterval: mode === "latest" ? 8000 : 0,
    fetchPolicy: "cache-and-network",
  });

  if (loading && !data) return <FeedSkeleton compact={compact} />;
  if (error) return <div className="empty">Failed to load — {error.message}</div>;

  const apiItems = selectItems(mode, data);
  const isDemo = apiItems.length === 0;
  const items = isDemo ? demoFeed(limit) : apiItems;

  if (compact) {
    return (
      <>
        {isDemo && <DemoBanner compact />}
        <ul style={{ listStyle: "none", padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {items.map((v) => (
            <li key={v.id}>
              <CardWrapper item={v} compact>
                <div
                  style={{
                    width: 140,
                    aspectRatio: "16/9",
                    background: v._gradient || "#1c1c1f",
                    borderRadius: 8,
                    flexShrink: 0,
                    overflow: "hidden",
                    position: "relative",
                  }}
                >
                  {v.thumbnailUrl && (
                    <img
                      src={absUrl(v.thumbnailUrl)}
                      alt=""
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  )}
                  {v._isDemo && <DemoBadge small />}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3 }}>{v.title}</div>
                  <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 4 }}>
                    @{v.creatorUsername} · {v.views.toLocaleString()} views
                  </div>
                </div>
              </CardWrapper>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <>
      {isDemo && <DemoBanner />}
      <div className="feed-grid">
        {items.map((v) => (
          <CardWrapper key={v.id} item={v}>
            <div className="thumb" style={v._gradient ? { background: v._gradient } : undefined}>
              {v.thumbnailUrl && <img src={absUrl(v.thumbnailUrl)} alt="" />}
              {!!v.durationSeconds && (
                <div className="duration">{formatDuration(v.durationSeconds)}</div>
              )}
              {v._isDemo && <DemoBadge />}
            </div>
            <div className="body">
              <h3>{v.title}</h3>
              <div className="meta">
                @{v.creatorUsername}
                <br />
                {v.views.toLocaleString()} views · {timeAgo(v.createdAt)}
              </div>
            </div>
          </CardWrapper>
        ))}
      </div>
    </>
  );
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

/**
 * Renders either a real <Link> for live videos, or a non-navigating <div>
 * for demo cards (so clicking a placeholder doesn't 404 the watch page).
 */
function CardWrapper({ item, compact, children }) {
  if (item._isDemo) {
    const demoStyle = compact
      ? { display: "flex", gap: 10, cursor: "not-allowed", opacity: 0.92 }
      : { cursor: "not-allowed", opacity: 0.92 };
    return (
      <div
        className={compact ? undefined : "video-card"}
        style={demoStyle}
        title="Demo placeholder — upload a video to populate the real feed"
        aria-disabled="true"
      >
        {children}
      </div>
    );
  }
  if (compact) {
    return (
      <Link to={`/watch/${item.id}`} style={{ display: "flex", gap: 10 }}>
        {children}
      </Link>
    );
  }
  return (
    <Link to={`/watch/${item.id}`} className="video-card">
      {children}
    </Link>
  );
}

function DemoBanner({ compact }) {
  return (
    <div
      style={{
        background: "rgba(99, 102, 241, 0.12)",
        border: "1px solid rgba(99, 102, 241, 0.35)",
        color: "#c7d2fe",
        padding: compact ? "8px 10px" : "10px 14px",
        borderRadius: 8,
        fontSize: 13,
        marginBottom: compact ? 12 : 16,
        lineHeight: 1.45,
      }}
    >
      <strong>Showing sample videos.</strong>{" "}
      Upload your first video on the <Link to="/upload" style={{ color: "#a5b4fc" }}>Upload page</Link> —
      once it finishes transcoding, real recommendations will replace these placeholders.
    </div>
  );
}

function DemoBadge({ small }) {
  return (
    <div
      style={{
        position: "absolute",
        top: 8,
        left: 8,
        background: "rgba(0,0,0,0.65)",
        color: "#fff",
        padding: small ? "1px 6px" : "2px 8px",
        borderRadius: 4,
        fontSize: small ? 9 : 10,
        fontWeight: 700,
        letterSpacing: 0.6,
      }}
    >
      DEMO
    </div>
  );
}

function FeedSkeleton({ compact }) {
  return (
    <div className={compact ? "" : "feed-grid"}>
      {Array.from({ length: compact ? 6 : 8 }).map((_, i) => (
        <div className="video-card" key={i} style={compact ? { display: "flex" } : {}}>
          <div className="thumb skeleton" style={compact ? { width: 140 } : {}} />
          <div className="body" style={{ flex: 1 }}>
            <div className="skeleton" style={{ height: 14, marginBottom: 8 }} />
            <div className="skeleton" style={{ height: 12, width: "60%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function absUrl(p) {
  if (!p) return "";
  // Gateway already returns absolute CDN URLs; only prepend the local
  // edge cache when we receive a bare key like "thumbnails/<id>.jpg".
  if (p.startsWith("http")) return p;
  const base = (import.meta.env?.VITE_CDN_BASE_URL || "http://localhost:8088").replace(/\/$/, "");
  return `${base}/${p.replace(/^\//, "")}`;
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
