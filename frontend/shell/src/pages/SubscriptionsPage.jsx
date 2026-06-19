import React from "react";
import { Link } from "react-router-dom";
import { gql, useQuery } from "@apollo/client";
import { useAuth } from "../auth";

/**
 * SubscriptionsPage — shows videos exclusively from channels the
 * current user has subscribed to, sorted newest-first.
 */

const SUB_FEED = gql`
  query SubFeed($limit: Int, $cursor: String) {
    subscriptionFeed(limit: $limit, cursor: $cursor) {
      items {
        id title creatorId creatorUsername thumbnailUrl durationSeconds views createdAt
      }
      nextCursor
    }
  }
`;

function formatDuration(s) {
  if (!s) return "";
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${m}:${sec}`;
}

function timeAgo(d) {
  const diff = (Date.now() - new Date(d).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(d).toLocaleDateString();
}

export default function SubscriptionsPage() {
  const { user } = useAuth();
  const { data, loading, error, fetchMore } = useQuery(SUB_FEED, {
    variables: { limit: 20 },
    skip: !user,
    fetchPolicy: "cache-and-network",
  });

  if (!user) {
    return (
      <div className="empty">
        <p style={{ fontSize: 18, marginBottom: 12 }}>Sign in to see videos from your subscriptions</p>
        <Link to="/auth" className="btn btn-primary">Sign in</Link>
      </div>
    );
  }

  if (loading && !data) return <div className="empty">Loading your feed…</div>;
  if (error) return <div className="empty">Something went wrong — {error.message}</div>;

  const videos = data?.subscriptionFeed?.items || [];
  const nextCursor = data?.subscriptionFeed?.nextCursor;

  if (!videos.length) {
    return (
      <div className="empty">
        <p style={{ fontSize: 48, margin: 0 }}>📺</p>
        <p style={{ fontSize: 18, marginBottom: 8 }}>No videos yet</p>
        <p style={{ color: "var(--text-mute)", maxWidth: 360, margin: "0 auto" }}>
          Subscribe to channels to see their latest videos here.
        </p>
      </div>
    );
  }

  function loadMore() {
    if (!nextCursor) return;
    fetchMore({
      variables: { cursor: nextCursor },
      updateQuery: (prev, { fetchMoreResult }) => {
        if (!fetchMoreResult) return prev;
        return {
          subscriptionFeed: {
            ...fetchMoreResult.subscriptionFeed,
            items: [...prev.subscriptionFeed.items, ...fetchMoreResult.subscriptionFeed.items],
          },
        };
      },
    });
  }

  return (
    <div className="search-page">
      <div className="search-head">
        <h1>Subscriptions</h1>
        <p className="search-meta">{videos.length} video{videos.length === 1 ? "" : "s"}</p>
      </div>

      <div className="feed-grid">
        {videos.map((v) => (
          <Link key={v.id} to={`/watch/${v.id}`} className="video-card">
            <div className="thumb">
              {v.thumbnailUrl ? (
                <img src={v.thumbnailUrl} alt={v.title} loading="lazy" />
              ) : null}
              {v.durationSeconds > 0 && (
                <span className="duration">{formatDuration(v.durationSeconds)}</span>
              )}
            </div>
            <div className="body">
              <h3>{v.title}</h3>
              <div className="meta">
                <div>{v.creatorUsername}</div>
                <div>
                  {v.views?.toLocaleString() || 0} views • {timeAgo(v.createdAt)}
                </div>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {nextCursor && (
        <div style={{ textAlign: "center", marginTop: 24 }}>
          <button className="btn" onClick={loadMore}>Load more</button>
        </div>
      )}
    </div>
  );
}
