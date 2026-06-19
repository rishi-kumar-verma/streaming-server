import React, { Suspense, lazy, useState } from "react";
import CategoryChips from "../components/CategoryChips";
import ShortsShelf from "../components/ShortsShelf";
import FeedBannerAd from "../components/FeedBannerAd";

const RecommendationsMF = lazy(() => import("mf_recommendations/Recommendations"));

/**
 * Home page composes the recommendations microfrontend so the shell
 * itself stays presentation-light. The shell decides *where* and the
 * remote decides *what* + *how*.
 *
 * We use mode="latest" here (which queries `videos()` directly off the
 * video service) instead of mode="personalized" (which depends on the
 * recommendation read-model). This guarantees that the moment a video
 * finishes transcoding it shows up on the home page — the read-model
 * powering /subscriptions can lag a few seconds behind Kafka.
 *
 * The category chip row above the feed is purely UI today: clicking
 * a chip just updates local state. Wiring it to a `category:` filter
 * on the `videos()` query is a one-line follow-up once we want it.
 *
 * A Shorts shelf is rendered between the chips and the long-form grid
 * so users can preview the vertical feed without leaving the home
 * page. It self-hides when there are no shorts in the catalog.
 */
export default function HomePage() {
  const [activeChip, setActiveChip] = useState("All");

  return (
    <div className="home">
      <div className="chips-sticky">
        <CategoryChips value={activeChip} onChange={setActiveChip} />
      </div>

      <ShortsShelf />

      {/* In-feed banner ad — shown between Shorts shelf and main feed.
          Premium users see nothing (ads service returns empty). */}
      <FeedBannerAd />

      <Suspense fallback={<FeedSkeleton />}>
        <RecommendationsMF mode="latest" />
      </Suspense>
    </div>
  );
}

function FeedSkeleton() {
  return (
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
  );
}
