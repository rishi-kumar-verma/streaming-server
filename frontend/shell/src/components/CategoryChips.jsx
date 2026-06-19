import React, { useRef } from "react";

/**
 * Horizontally-scrolling chip row that sits below the Topbar on Home
 * and the recommendation surfaces. Visual model is YouTube's "All /
 * Music / News / Mixes / …" selector. The chips don't filter yet —
 * that's a follow-up task — but they're already routed through state
 * via `value` / `onChange` so wiring them up is one mutation away.
 *
 * Scroll affordances: small arrow buttons appear on either side when
 * the row overflows. We hide the native scrollbar and use the buttons
 * to nudge the row by ~80% of its visible width.
 */
const DEFAULT_CHIPS = [
  "All",
  "Music",
  "News",
  "Mixes",
  "Gaming",
  "Live",
  "Comedy",
  "Podcasts",
  "Education",
  "Sports",
  "Cooking",
  "Tech",
  "Travel",
  "Vlogs",
  "Fashion",
];

export default function CategoryChips({
  chips = DEFAULT_CHIPS,
  value = "All",
  onChange,
}) {
  const trackRef = useRef(null);

  function nudge(direction) {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  }

  return (
    <div className="chip-row">
      <button
        type="button"
        className="chip-nudge chip-nudge--left"
        onClick={() => nudge(-1)}
        aria-label="Scroll left"
      >
        ‹
      </button>

      <div className="chip-track" ref={trackRef}>
        {chips.map((c) => (
          <button
            key={c}
            type="button"
            className={`chip ${value === c ? "is-active" : ""}`}
            onClick={() => onChange && onChange(c)}
          >
            {c}
          </button>
        ))}
      </div>

      <button
        type="button"
        className="chip-nudge chip-nudge--right"
        onClick={() => nudge(1)}
        aria-label="Scroll right"
      >
        ›
      </button>
    </div>
  );
}
