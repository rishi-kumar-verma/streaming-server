import React, { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { gql, useQuery } from "@apollo/client";

/**
 * /search?q=… results page.
 *
 * Hits `searchVideos` on the gateway and renders the same grid layout
 * the recommendations microfrontend uses, so the visual idiom matches.
 * Pagination is "Load more" rather than infinite scroll because search
 * intent typically resolves in the first page or two; an explicit
 * affordance is calmer.
 */
const SEARCH = gql`
  query Search($q: String!, $limit: Int!, $cursor: String) {
    searchVideos(q: $q, limit: $limit, cursor: $cursor) {
      items {
        id
        title
        creatorUsername
        thumbnailUrl
        durationSeconds
        views
        createdAt
      }
      nextCursor
    }
  }
`;

export default function SearchResultsPage() {
  const [params] = useSearchParams();
  const q = (params.get("q") || "").trim();
  const skip = !q;

  const { data, loading, error, fetchMore } = useQuery(SEARCH, {
    variables: { q, limit: 24, cursor: null },
    skip,
    fetchPolicy: "cache-and-network",
    notifyOnNetworkStatusChange: true,
  });

  const items = data?.searchVideos?.items || [];
  const nextCursor = data?.searchVideos?.nextCursor || null;

  const empty = !loading && !error && items.length === 0;
  const heading = useMemo(() => (q ? `Results for “${q}”` : "Search"), [q]);

  if (!q) {
    return (
      <div className="empty">
        Type something into the search box or tap the mic to get started.
      </div>
    );
  }

  return (
    <div className="search-page">
      <header className="search-head">
        <h1>{heading}</h1>
        {!loading && !error && (
          <p className="search-meta">
            {items.length === 0
              ? "No matches"
              : `${items.length}${nextCursor ? "+" : ""} ${
                  items.length === 1 ? "match" : "matches"
                }`}
          </p>
        )}
      </header>

      {error && <div className="form-error">Search failed: {error.message}</div>}

      {loading && items.length === 0 && (
        <div className="feed-grid">
          {Array.from({ length: 8 }).map((_, i) => (
            <div className="video-card" key={i}>
              <div className="thumb skeleton" />
              <div className="body">
                <div className="skeleton" style={{ height: 14, marginBottom: 8 }} />
                <div className="skeleton" style={{ height: 12, width: "60%" }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {empty && (
        <div className="empty" style={{ padding: 48 }}>
          <p>No videos match <strong>“{q}”</strong>.</p>
          <p style={{ fontSize: 13, color: "var(--text-mute)" }}>
            Check the spelling or try a broader term.
          </p>
        </div>
      )}

      {items.length > 0 && (
        <>
          <div className="feed-grid">
            {items.map((v) => (
              <Link key={v.id} to={`/watch/${v.id}`} className="video-card">
                <div className="thumb">
                  {v.thumbnailUrl ? (
                    <img src={v.thumbnailUrl} alt="" loading="lazy" />
                  ) : null}
                  {!!v.durationSeconds && (
                    <div className="duration">{formatDuration(v.durationSeconds)}</div>
                  )}
                </div>
                <div className="body">
                  <h3>{v.title}</h3>
                  <div className="meta">
                    @{v.creatorUsername}
                    <br />
                    {v.views.toLocaleString()} views · {timeAgo(v.createdAt)}
                  </div>
                </div>
              </Link>
            ))}
          </div>

          {nextCursor && (
            <div style={{ textAlign: "center", marginTop: 24 }}>
              <button
                className="btn btn-ghost"
                disabled={loading}
                onClick={() =>
                  fetchMore({
                    variables: { q, limit: 24, cursor: nextCursor },
                    updateQuery: (prev, { fetchMoreResult }) => {
                      if (!fetchMoreResult) return prev;
                      const seen = new Set(
                        prev.searchVideos.items.map((v) => v.id)
                      );
                      return {
                        searchVideos: {
                          __typename: prev.searchVideos.__typename,
                          items: [
                            ...prev.searchVideos.items,
                            ...fetchMoreResult.searchVideos.items.filter(
                              (v) => !seen.has(v.id)
                            ),
                          ],
                          nextCursor: fetchMoreResult.searchVideos.nextCursor,
                        },
                      };
                    },
                  })
                }
              >
                {loading ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function formatDuration(s) {
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${m}:${sec}`;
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
