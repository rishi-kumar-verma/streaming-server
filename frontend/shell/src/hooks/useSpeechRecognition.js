import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Thin React wrapper around the Web Speech API
 * (`window.SpeechRecognition` / `webkitSpeechRecognition`).
 *
 * Returns a stable object with:
 *   - supported      Boolean — true when the browser exposes the API.
 *                              Safari/Chrome/Edge on macOS support it;
 *                              Firefox and most Linux Chromium builds do not.
 *   - listening      Boolean — true while a recognition session is open.
 *   - transcript     String  — the latest hypothesis, updated live as
 *                              interim results stream in.
 *   - finalTranscript String — set once the user stops speaking and
 *                              the engine emits its final result.
 *   - error          String|null — populated on no-speech / permission
 *                                  denial / network errors.
 *   - start({ onFinal }) — begin a session. The optional `onFinal`
 *                          callback fires with the final transcript so
 *                          the caller can submit a search without
 *                          plumbing useEffect-on-state.
 *   - stop()         — abort the current session.
 *   - reset()        — clear transcript + error between sessions.
 *
 * The hook is single-shot: each `start()` triggers one recognition
 * session that ends on either the user's silence, an error, or an
 * explicit `stop()`. We don't enable `continuous` mode because it
 * keeps the mic hot and trips macOS's privacy indicator endlessly.
 */
export default function useSpeechRecognition({
  lang = "en-US",
  interimResults = true,
} = {}) {
  // Look up the constructor lazily so SSR doesn't blow up.
  const SR =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;
  const supported = !!SR;

  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [error, setError] = useState(null);

  // The actual recognition instance + the per-session onFinal callback
  // live in refs so we don't trigger re-renders on every interim hit.
  const recRef = useRef(null);
  const onFinalRef = useRef(null);

  const reset = useCallback(() => {
    setTranscript("");
    setFinalTranscript("");
    setError(null);
  }, []);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const start = useCallback(
    ({ onFinal } = {}) => {
      if (!SR) {
        setError("Voice search isn't supported in this browser.");
        return;
      }
      // If a session was already running, kill it first so we don't
      // get a double `start()` error from the underlying API.
      if (recRef.current) {
        try { recRef.current.abort(); } catch { }
      }

      reset();
      onFinalRef.current = onFinal || null;

      const rec = new SR();
      rec.lang = lang;
      rec.interimResults = interimResults;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => setListening(true);
      rec.onresult = (event) => {
        // Concatenate the streaming hypothesis. Some browsers send
        // multiple result chunks; the most-recent transcript is what
        // we want to display.
        let interim = "";
        let final = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          if (r.isFinal) final += r[0].transcript;
          else interim += r[0].transcript;
        }
        if (final) {
          const cleaned = final.trim();
          setFinalTranscript(cleaned);
          setTranscript(cleaned);
          // Fire the per-session callback. We do this synchronously so
          // the caller's submit logic runs before `onend` flips
          // `listening` to false and unmounts any overlay.
          if (onFinalRef.current) {
            try { onFinalRef.current(cleaned); } catch { }
          }
        } else {
          setTranscript(interim.trim());
        }
      };
      rec.onerror = (event) => {
        // Friendly messages for the common cases.
        const map = {
          "not-allowed": "Microphone permission denied.",
          "service-not-allowed": "Microphone permission denied.",
          "no-speech": "We didn't hear anything — try again.",
          "audio-capture": "No microphone found.",
          network: "Network error reaching the speech service.",
          aborted: null, // intentional stop()
        };
        const msg = map[event.error];
        if (msg !== null) setError(msg || `Voice error: ${event.error}`);
      };
      rec.onend = () => {
        setListening(false);
        recRef.current = null;
      };

      try {
        rec.start();
        recRef.current = rec;
      } catch (e) {
        setError(`Couldn't start mic: ${e.message}`);
      }
    },
    [SR, lang, interimResults, reset]
  );

  // Safety net — abort any in-flight session if the component using
  // the hook unmounts mid-listen.
  useEffect(() => {
    return () => {
      if (recRef.current) {
        try { recRef.current.abort(); } catch { }
      }
    };
  }, []);

  return {
    supported,
    listening,
    transcript,
    finalTranscript,
    error,
    start,
    stop,
    reset,
  };
}
