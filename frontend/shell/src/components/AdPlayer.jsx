import React, { useState, useEffect, useRef } from "react";
import { gql, useQuery, useMutation } from "@apollo/client";

/**
 * AdPlayer — injects pre-roll / mid-roll / overlay ads into the video player.
 * Checks if the user is premium (no ads shown to premium users).
 * Tracks impressions, clicks, skips, and completions.
 */

const SERVE_ADS = gql`
  query ServeAds($position: String, $videoCategory: String) {
    serveAds(position: $position, videoCategory: $videoCategory) {
      id type mediaUrl thumbnailUrl clickUrl ctaText
      skippable skipAfterSeconds durationSeconds position
      advertiser title
    }
  }
`;

const TRACK_EVENT = gql`
  mutation TrackAd($adId: ID!, $type: String!, $videoId: String) {
    trackAdEvent(adId: $adId, type: $type, videoId: $videoId)
  }
`;

export default function AdPlayer({ position = "pre_roll", videoId, videoCategory, onAdComplete, onAdSkip }) {
  const { data, loading } = useQuery(SERVE_ADS, {
    variables: { position, videoCategory },
    fetchPolicy: "no-cache",
  });
  const [trackEvent] = useMutation(TRACK_EVENT);
  const [currentAdIndex, setCurrentAdIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [canSkip, setCanSkip] = useState(false);
  const [adStarted, setAdStarted] = useState(false);
  const videoRef = useRef(null);
  const timerRef = useRef(null);

  const ads = data?.serveAds || [];
  const currentAd = ads[currentAdIndex];

  // No ads to show
  useEffect(() => {
    if (!loading && !ads.length) {
      onAdComplete?.();
    }
  }, [loading, ads.length]);

  // Start timer when ad plays
  useEffect(() => {
    if (!currentAd || !adStarted) return;
    timerRef.current = setInterval(() => {
      setElapsed((e) => {
        const next = e + 1;
        if (currentAd.skippable && next >= currentAd.skipAfterSeconds) {
          setCanSkip(true);
        }
        // Image ads auto-complete when the duration expires.
        if (currentAd.type !== "video" && next >= currentAd.durationSeconds) {
          clearInterval(timerRef.current);
          handleAutoComplete();
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, [currentAd, adStarted]);

  function handleAutoComplete() {
    if (currentAd) {
      trackEvent({ variables: { adId: currentAd.id, type: "complete", videoId } }).catch(() => {});
    }
    advanceOrComplete();
  }

  // Track impression on mount
  useEffect(() => {
    if (currentAd) {
      trackEvent({ variables: { adId: currentAd.id, type: "impression", videoId } }).catch(() => {});
      setAdStarted(true);
      setElapsed(0);
      setCanSkip(!currentAd.skippable ? false : false);
    }
  }, [currentAd?.id]);

  function handleSkip() {
    trackEvent({ variables: { adId: currentAd.id, type: "skip", videoId } }).catch(() => {});
    clearInterval(timerRef.current);
    advanceOrComplete();
    onAdSkip?.();
  }

  function handleComplete() {
    trackEvent({ variables: { adId: currentAd.id, type: "complete", videoId } }).catch(() => {});
    clearInterval(timerRef.current);
    advanceOrComplete();
  }

  function handleClick() {
    trackEvent({ variables: { adId: currentAd.id, type: "click", videoId } }).catch(() => {});
    if (currentAd.clickUrl) window.open(currentAd.clickUrl, "_blank");
  }

  function advanceOrComplete() {
    if (currentAdIndex < ads.length - 1) {
      setCurrentAdIndex((i) => i + 1);
      setElapsed(0);
      setCanSkip(false);
      setAdStarted(false);
    } else {
      onAdComplete?.();
    }
  }

  if (loading) return null;
  if (!currentAd) return null;

  return (
    <div className="ad-player-overlay">
      <div className="ad-player-container">
        {/* Ad label */}
        <div className="ad-label">
          <span className="ad-badge">Ad</span>
          <span className="ad-advertiser">{currentAd.advertiser}</span>
          <span className="ad-timer">
            {currentAd.durationSeconds - elapsed}s
          </span>
        </div>

        {/* Video or image ad */}
        {currentAd.type === "video" ? (
          <video
            ref={videoRef}
            src={currentAd.mediaUrl}
            autoPlay
            muted={false}
            onEnded={handleComplete}
            className="ad-video"
            playsInline
          />
        ) : (
          <div
            className="ad-image"
            style={{ backgroundImage: `url(${currentAd.mediaUrl})` }}
            onClick={handleClick}
          />
        )}

        {/* CTA button */}
        {currentAd.clickUrl && (
          <button className="ad-cta" onClick={handleClick}>
            {currentAd.ctaText || "Learn More"} →
          </button>
        )}

        {/* Skip button */}
        {currentAd.skippable && (
          <button
            className={`ad-skip ${canSkip ? "is-ready" : ""}`}
            onClick={canSkip ? handleSkip : undefined}
            disabled={!canSkip}
          >
            {canSkip
              ? "Skip Ad ▶"
              : `Skip in ${currentAd.skipAfterSeconds - elapsed}s`}
          </button>
        )}

        {/* Progress bar */}
        <div className="ad-progress">
          <div
            className="ad-progress-fill"
            style={{ width: `${(elapsed / currentAd.durationSeconds) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
