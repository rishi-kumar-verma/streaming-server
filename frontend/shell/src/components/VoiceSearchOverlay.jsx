import React, { useEffect, useRef } from "react";
import useSpeechRecognition from "../hooks/useSpeechRecognition";

/**
 * Full-screen overlay for voice search.
 *
 * Opens, asks for mic permission, listens for one utterance, and then:
 *   - on a final result, calls `onSubmit(transcript)` and closes
 *   - on error, shows the error inline and lets the user retry
 *   - on backdrop click / Esc / Cancel, closes without submitting
 *
 * Heavy lifting (lifecycle, abort-on-unmount, error mapping) lives in
 * `useSpeechRecognition` so this component stays mostly presentational.
 */
export default function VoiceSearchOverlay({ open, onClose, onSubmit }) {
  const { listening, transcript, finalTranscript, error, supported, start, stop, reset } =
    useSpeechRecognition();
  const submittedRef = useRef(false);

  // Auto-start the recognition when the overlay opens. We start it
  // here (rather than on a button click) so the user gets straight
  // into "Listening…" — matches the Google Search / YouTube UX.
  useEffect(() => {
    if (!open) return;
    submittedRef.current = false;
    reset();
    if (supported) {
      start({
        onFinal: (text) => {
          if (!text) return;
          submittedRef.current = true;
          onSubmit(text);
        },
      });
    }
    // Don't include `start`/`reset` to avoid restarting on every render.
    // The mount-only run is intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, supported]);

  // Esc closes the overlay.
  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") handleClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function handleClose() {
    stop();
    onClose();
  }

  function handleRetry() {
    reset();
    start({
      onFinal: (text) => {
        if (!text) return;
        submittedRef.current = true;
        onSubmit(text);
      },
    });
  }

  if (!open) return null;

  return (
    <div className="voice-backdrop" onClick={handleClose} role="dialog" aria-modal="true">
      <div className="voice-card" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="voice-close"
          onClick={handleClose}
          aria-label="Close voice search"
        >
          ✕
        </button>

        {!supported && (
          <div className="voice-state">
            <div className="voice-mic voice-mic-error" aria-hidden>🎙️</div>
            <h2>Voice search isn't supported in this browser</h2>
            <p className="voice-hint">
              Try Chrome, Edge or Safari on macOS / iOS, or type your search
              into the search box instead.
            </p>
          </div>
        )}

        {supported && error && (
          <div className="voice-state">
            <div className="voice-mic voice-mic-error" aria-hidden>⚠️</div>
            <h2>{error}</h2>
            <p className="voice-hint">
              {error.includes("permission")
                ? "Allow microphone access in your browser settings, then try again."
                : "Tap the button below to try once more."}
            </p>
            <button type="button" className="btn btn-primary" onClick={handleRetry}>
              Try again
            </button>
          </div>
        )}

        {supported && !error && (
          <div className="voice-state">
            <div
              className={`voice-mic ${listening ? "is-listening" : ""}`}
              aria-hidden
            >
              🎙️
            </div>
            <h2>
              {listening
                ? transcript
                  ? `“${transcript}”`
                  : "Listening…"
                : finalTranscript
                ? `“${finalTranscript}”`
                : "Tap the mic to speak"}
            </h2>
            <p className="voice-hint">
              {listening
                ? "Say something like “lo-fi beats” or “@platform_eng”."
                : "Press Esc to cancel."}
            </p>
            {!listening && (
              <button type="button" className="btn btn-primary" onClick={handleRetry}>
                {finalTranscript ? "Try again" : "Start listening"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
