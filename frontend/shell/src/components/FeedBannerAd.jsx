import React, { useEffect, useState } from "react";
import { gql, useQuery, useMutation } from "@apollo/client";

/**
 * FeedBannerAd — a display-ad card injected between video cards in the
 * home feed. Blends with the grid layout while being clearly marked as
 * an advertisement.
 *
 * Premium users see nothing (the query returns an empty list).
 * Free users get a single banner from the ad-serving pipeline.
 */

const SERVE_BANNER = gql`
  query ServeBanner {
    serveAds(position: "pre_roll") {
      id type mediaUrl thumbnailUrl clickUrl ctaText
      advertiser title durationSeconds
    }
  }
`;

const TRACK_EVENT = gql`
  mutation TrackBanner($adId: ID!, $type: String!) {
    trackAdEvent(adId: $adId, type: $type)
  }
`;

export default function FeedBannerAd() {
  const { data } = useQuery(SERVE_BANNER, { fetchPolicy: "no-cache" });
  const [trackEvent] = useMutation(TRACK_EVENT);
  const [dismissed, setDismissed] = useState(false);
  const [tracked, setTracked] = useState(false);

  const ad = data?.serveAds?.[0];

  // Track impression once
  useEffect(() => {
    if (ad && !tracked) {
      trackEvent({ variables: { adId: ad.id, type: "impression" } }).catch(() => {});
      setTracked(true);
    }
  }, [ad?.id]);

  if (!ad || dismissed) return null;

  function handleClick() {
    trackEvent({ variables: { adId: ad.id, type: "click" } }).catch(() => {});
    if (ad.clickUrl) window.open(ad.clickUrl, "_blank", "noopener");
  }

  return (
    <div className="feed-banner-ad" role="complementary" aria-label="Advertisement">
      <div className="feed-banner-ad-inner" onClick={handleClick}>
        <img
          src={ad.mediaUrl || ad.thumbnailUrl}
          alt={ad.title}
          className="feed-banner-ad-img"
        />
        <div className="feed-banner-ad-body">
          <div className="feed-banner-ad-top">
            <span className="ad-badge">Ad</span>
            <span className="feed-banner-ad-advertiser">{ad.advertiser}</span>
            <button
              className="feed-banner-ad-close"
              onClick={(e) => { e.stopPropagation(); setDismissed(true); }}
              aria-label="Dismiss ad"
            >
              ✕
            </button>
          </div>
          <h4 className="feed-banner-ad-title">{ad.title}</h4>
          {ad.ctaText && (
            <span className="feed-banner-ad-cta">{ad.ctaText} →</span>
          )}
        </div>
      </div>
    </div>
  );
}
