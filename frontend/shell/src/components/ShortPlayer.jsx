import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";

/**
 * ShortPlayer — single vertical HLS clip.
 *
 * Responsibilities:
 *   - Attach hls.js (or native Safari HLS) to the <video>.
 *   - Auto play when `active` flips true, pause otherwise.
 *   - Loop (Shorts replay forever until you scroll away).
 *   - Honour the global `muted` prop so unmuting one Short unmutes them
 *     all — matches the TikTok / YouTube Shorts contract.
 *   - Tap-to-toggle play/pause + a visible progress bar.
 *
 * Autoplay caveat: every desktop + mobile browser blocks playback with
 * sound until the user has interacted with the page. We default to
 * muted=true so the first card starts playing without a click; the
 * mute toggle lives in the parent's right-rail.
 */
export default function ShortPlayer({ src, poster, active, muted, onToggleMute }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [needsTap, setNeedsTap] = useState(false);

  // Attach HLS once per src change.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
    } else if (Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.loadSource(src);
      hls.attachMedia(video);
      hlsRef.current = hls;
    } else {
      // Last-ditch fallback — modern browsers all support one of the
      // above paths; this only fires on very old WebKit forks.
      video.src = src;
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [src]);

  // Wire up autoplay tied to `active`. We deliberately rewind to 0
  // when becoming active so the user always starts a new short from
  // the beginning, matching TikTok/Shorts UX.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (active) {
      try { video.currentTime = 0; } catch { /* ignore */ }
      video.muted = muted;
      const p = video.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          // Autoplay blocked — surface a tap-to-play overlay.
          setNeedsTap(true);
        });
      }
    } else {
      video.pause();
    }
  }, [active, muted]);

  // Keep the <video> muted state in sync when only `muted` changes.
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.muted = muted;
  }, [muted]);

  function onPlay()  { setPlaying(true);  setNeedsTap(false); }
  function onPause() { setPlaying(false); }
  function onTimeUpdate() {
    const v = videoRef.current;
    if (v && v.duration > 0) setProgress((v.currentTime / v.duration) * 100);
  }

  function togglePlay(e) {
    // Don't intercept clicks on the side rail / info overlay.
    if (e && e.target !== e.currentTarget && e.target.tagName !== "VIDEO") return;
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => setNeedsTap(true));
    else v.pause();
  }

  if (!src) {
    return (
      <div
        className="short-poster"
        style={poster ? { backgroundImage: `url(${poster})` } : undefined}
      >
        <div className="short-processing">Video still processing…</div>
      </div>
    );
  }

  return (
    <div className="short-player" onClick={togglePlay}>
      <video
        ref={videoRef}
        poster={poster || undefined}
        playsInline
        loop
        preload={active ? "auto" : "metadata"}
        muted={muted}
        onPlay={onPlay}
        onPause={onPause}
        onTimeUpdate={onTimeUpdate}
      />

      {/* Big centre play icon when paused (and not in the tap-to-play state) */}
      {!playing && !needsTap && (
        <button
          type="button"
          className="short-playicon"
          aria-label="Play"
          onClick={(e) => { e.stopPropagation(); togglePlay(); }}
        >
          ▶
        </button>
      )}

      {/* Autoplay-blocked overlay: most often on first load before the
          user has interacted with the page. Tapping once both starts
          playback and unmutes if the user wants sound. */}
      {needsTap && (
        <button
          type="button"
          className="short-tap-overlay"
          onClick={(e) => {
            e.stopPropagation();
            const v = videoRef.current;
            if (!v) return;
            v.muted = false;
            onToggleMute?.(); // bubble so the global mute state flips too
            v.play().then(() => setNeedsTap(false)).catch(() => {});
          }}
        >
          <span className="short-tap-glyph">🔊 ▶</span>
          <span className="short-tap-label">Tap for sound</span>
        </button>
      )}

      {/* Thin bottom progress bar */}
      <div className="short-progress" aria-hidden>
        <div className="short-progress-bar" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}
