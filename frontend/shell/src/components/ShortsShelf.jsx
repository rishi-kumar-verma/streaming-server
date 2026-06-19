import React from "react";
import { Link } from "react-router-dom";
import { gql, useQuery } from "@apollo/client";

/**
 * Horizontal preview shelf shown above the home feed.
 *
 * Loads the first 8 shorts and renders them as vertical 9:16 thumbnails
 * the user can horizontally scroll through. Clicking one navigates to
 * `/shorts/<id>` which deep-links into the vertical Shorts deck.
 *
 * Self-hides if there are no shorts available yet (so a fresh install
 * doesn't show an empty rail).
 */
const SHORTS_PREVIEW = gql`
  query ShortsPreview($limit: Int!) {
    shorts(limit: $limit) {
      items {
        id title creatorUsername thumbnailUrl views
      }
    }
  }
`;

export default function ShortsShelf({ limit = 8 }) {
  const { data, loading } = useQuery(SHORTS_PREVIEW, {
    variables: { limit },
    fetchPolicy: "cache-and-network",
  });

  const items = data?.shorts?.items || [];
  if (loading && items.length === 0) return null;
  if (items.length === 0) return null;

  return (
    <section className="shorts-shelf" aria-labelledby="shorts-shelf-heading">
      <div className="shorts-shelf-head">
        <h2 id="shorts-shelf-heading" className="shorts-shelf-title">
          <span className="shorts-shelf-icon" aria-hidden>🎬</span> Shorts
        </h2>
        <Link to="/shorts" className="shorts-shelf-more">View all →</Link>
      </div>
      <div className="shorts-shelf-track">
        {items.map((v) => (
          <Link
            key={v.id}
            to={`/shorts/${v.id}`}
            className="shorts-shelf-card"
            title={v.title}
          >
            <div className="shorts-shelf-thumb">
              {v.thumbnailUrl ? (
                <img src={v.thumbnailUrl} alt="" loading="lazy" />
              ) : (
                <div className="shorts-shelf-thumb-fallback" />
              )}
            </div>
            <div className="shorts-shelf-meta">
              <div className="shorts-shelf-card-title">{v.title}</div>
              <div className="shorts-shelf-card-views">
                {v.views.toLocaleString()} views
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
