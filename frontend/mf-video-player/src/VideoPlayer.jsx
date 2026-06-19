import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

/**
 * Adaptive-bitrate video player.
 *
 * Strategy:
 *   1. If the browser can play HLS natively (Safari) we set <video src> directly.
 *   2. Otherwise we attach hls.js so Chrome/Firefox/Edge can play `.m3u8`.
 *
 * The component exposes a small overlay showing currently-selected
 * quality level + a manual override picker.
 *
 * Props:
 *   - src:      URL of the master `.m3u8` playlist.
 *   - poster:   URL to a fallback thumbnail shown before play starts.
 *   - autoPlay: when true, attempt to start playback as soon as the
 *               manifest is parsed. Browsers will reject autoplay with
 *               sound on a first visit; we don't try to mute here —
 *               the parent decides whether that tradeoff is acceptable.
 *   - onEnded:  fires when the video reaches the end. Used by the
 *               WatchPage playlist mode to advance to the next item.
 */
export default function VideoPlayer({ src, poster, autoPlay = false, onEnded }) {
  const ref = useRef(null);
  const [levels, setLevels] = useState([]);
  const [currentLevel, setCurrentLevel] = useState(-1);
  const [error, setError] = useState(null);

  useEffect(() => {
    const video = ref.current;
    if (!video || !src) return;

    let hls;
    setError(null);
    setLevels([]);
    setCurrentLevel(-1);

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
    } else if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.loadSource(src);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        setLevels(data.levels || []);
        if (autoPlay) {
          // The play() promise rejects when the browser blocks unmuted
          // autoplay. We swallow that — the user can hit play manually.
          video.play().catch(() => { });
        }
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => setCurrentLevel(data.level));
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) setError(`Playback error: ${data.details}`);
      });
    } else {
      setError("Your browser doesn't support HLS streaming.");
    }

    // Native autoplay path (Safari) — fire after the metadata loads.
    function onMeta() {
      if (autoPlay) video.play().catch(() => { });
    }
    video.addEventListener("loadedmetadata", onMeta);

    return () => {
      video.removeEventListener("loadedmetadata", onMeta);
      if (hls) hls.destroy();
    };
  }, [src, autoPlay]);

  // Bridge the native <video> ended event to the caller's onEnded so
  // playlists can advance without poking into the DOM themselves.
  useEffect(() => {
    const video = ref.current;
    if (!video || !onEnded) return;
    function handle() { onEnded(); }
    video.addEventListener("ended", handle);
    return () => video.removeEventListener("ended", handle);
  }, [onEnded]);

  if (!src) {
    return (
      <div style={styles.placeholder}>
        <div>Video is still processing…</div>
      </div>
    );
  }

  return (
    <div style={styles.wrapper}>
      <video ref={ref} controls poster={poster} style={styles.video} />
      <div style={styles.overlay}>
        {levels.length > 0 && (
          <select
            value={currentLevel}
            onChange={(e) => {
              const idx = Number(e.target.value);
              setCurrentLevel(idx);
              // The active hls.js instance lives on the video element via
              // its event handlers; the easiest way to flip levels is to
              // expose it on window for the demo. Production code would
              // hold the ref via React state.
              if (window.__hls) window.__hls.currentLevel = idx;
            }}
            style={styles.select}
          >
            <option value={-1}>Auto</option>
            {levels.map((l, i) => (
              <option key={i} value={i}>
                {l.height}p · {(l.bitrate / 1000).toFixed(0)} kbps
              </option>
            ))}
          </select>
        )}
        {error && <div style={styles.error}>{error}</div>}
      </div>
    </div>
  );
}

const styles = {
  wrapper: {
    position: "relative",
    background: "#000",
    borderRadius: 12,
    overflow: "hidden",
    aspectRatio: "16 / 9",
  },
  video: { width: "100%", height: "100%", display: "block", background: "#000" },
  overlay: {
    position: "absolute",
    top: 12,
    right: 12,
    display: "flex",
    gap: 8,
  },
  select: {
    background: "rgba(0,0,0,0.7)",
    color: "white",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: 6,
    padding: "4px 8px",
    fontSize: 12,
  },
  error: {
    background: "rgba(255,44,85,0.9)",
    color: "white",
    padding: "4px 8px",
    borderRadius: 6,
    fontSize: 12,
  },
  placeholder: {
    aspectRatio: "16 / 9",
    background: "#1c1c1f",
    color: "#a1a1aa",
    display: "grid",
    placeItems: "center",
    borderRadius: 12,
  },
};
