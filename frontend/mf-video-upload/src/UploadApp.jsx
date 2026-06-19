import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * UploadApp — exposed by the upload microfrontend.
 *
 * Three-phase upload pipeline:
 *
 *   1. presign  — ask the gateway for a pre-signed S3 PUT URL
 *   2. upload   — XHR streams the file directly to S3 (real progress,
 *                 with cancel + retry + speed/ETA estimation)
 *   3. register — POST metadata to the video-service so the row + Kafka
 *                 event kick off the transcoder worker pool
 *
 * After register we poll `video(id)` until `status === "ready"` so the
 * creator gets live transcoding feedback (with the real thumbnail) and
 * can keep editing description / tags / visibility while it processes.
 *
 * Bytes never traverse our application servers, so even a 2 GB video
 * doesn't tie up Node event loops.
 */
const GRAPHQL_URL = "http://localhost:4000/graphql";
const MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB — keep in sync with UPLOAD_MAX_BYTES
const ACCEPTED_EXT = /\.(mp4|mov|m4v|mkv|webm|avi)$/i;
const TITLE_MAX = 100;
const DESC_MAX = 5000;
const POLL_MS = 2000;
const POLL_MAX_MS = 5 * 60 * 1000; // give up after 5 min

async function gql(query, variables, token) {
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message);
  return json.data;
}

function humanBytes(n) {
  if (!n && n !== 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function humanRate(bps) {
  if (!bps || bps <= 0) return "—";
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function humanEta(seconds) {
  if (!isFinite(seconds) || seconds <= 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s left`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s left`;
}

function formatDuration(s) {
  if (!s || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ */
/*  Step indicator across the top of the form                         */
/* ------------------------------------------------------------------ */
function StepBar({ phase, hasFile }) {
  const steps = [
    { key: "select", label: "Select file" },
    { key: "details", label: "Add details" },
    { key: "upload", label: "Upload" },
    { key: "process", label: "Processing" },
  ];
  // Which step is "active" right now
  let activeIdx = 0;
  if (hasFile) activeIdx = 1;
  if (phase === "presign" || phase === "upload") activeIdx = 2;
  if (phase === "register" || phase === "polling" || phase === "ready") activeIdx = 3;

  return (
    <div className="up-steps">
      {steps.map((s, i) => {
        const state = i < activeIdx ? "done" : i === activeIdx ? "active" : "pending";
        return (
          <div key={s.key} className={`up-step is-${state}`}>
            <div className="up-step-dot">
              {state === "done" ? "✓" : i + 1}
            </div>
            <span>{s.label}</span>
            {i < steps.length - 1 && <div className="up-step-line" />}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main component                                                    */
/* ------------------------------------------------------------------ */
export default function UploadApp() {
  const fileRef = useRef(null);
  const xhrRef = useRef(null);
  const pollRef = useRef(null);
  const previewVideoRef = useRef(null);

  const [meta, setMeta] = useState({
    title: "",
    description: "",
    tags: "",
    category: "general",
    visibility: "public",
    isShort: false,
    isShortAuto: false, // tracked separately so we know the source
  });
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [fileMeta, setFileMeta] = useState({ duration: 0, width: 0, height: 0 });

  const [progress, setProgress] = useState(0);
  const [uploadStats, setUploadStats] = useState({ loaded: 0, total: 0, rate: 0, eta: 0 });
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState(""); // "presign" | "upload" | "register" | "polling" | "ready"
  const [createdVideo, setCreatedVideo] = useState(null);
  const [err, setErr] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [savedAt, setSavedAt] = useState(null);

  /* --------------- file selection + local preview --------------- */
  const clearPreview = useCallback(() => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setFileMeta({ duration: 0, width: 0, height: 0 });
  }, [previewUrl]);

  const chooseFile = useCallback(
    (f) => {
      setErr(null);
      if (!f) return;

      // Validate first — never load a bad file into the <video> element
      if (!ACCEPTED_EXT.test(f.name) && !f.type.startsWith("video/")) {
        setErr(`"${f.name}" doesn't look like a video file.`);
        return;
      }
      if (f.size > MAX_BYTES) {
        setErr(`File is ${humanBytes(f.size)} — limit is ${humanBytes(MAX_BYTES)}.`);
        return;
      }
      if (f.size === 0) {
        setErr("That file is empty.");
        return;
      }

      clearPreview();
      setFile(f);
      const url = URL.createObjectURL(f);
      setPreviewUrl(url);

      // Auto-fill the title from the filename only if the user hasn't typed one
      setMeta((m) =>
        m.title ? m : { ...m, title: f.name.replace(/\.[^.]+$/, "").slice(0, TITLE_MAX) }
      );
    },
    [clearPreview]
  );

  // When the local <video> finishes probing the file, capture duration
  // + dimensions so we can auto-detect Shorts and show a nice summary.
  function onPreviewMeta() {
    const v = previewVideoRef.current;
    if (!v) return;
    const duration = Math.round(v.duration || 0);
    const width = v.videoWidth || 0;
    const height = v.videoHeight || 0;
    setFileMeta({ duration, width, height });

    // Auto-flag as Short: short clip OR portrait orientation
    const isVertical = height > width && height > 0;
    const isShortDuration = duration > 0 && duration <= 60;
    if (isShortDuration || isVertical) {
      setMeta((m) => (m.isShort ? m : { ...m, isShort: true, isShortAuto: true }));
    }
  }

  /* --------------- drag and drop + paste support --------------- */
  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    const list = e.dataTransfer.files;
    if (!list || list.length === 0) return;
    if (list.length > 1) setErr("Only one file at a time, please.");
    chooseFile(list[0]);
  }
  function onDragOver(e) {
    e.preventDefault();
    if (!dragOver) setDragOver(true);
  }
  function onDragLeave(e) {
    e.preventDefault();
    setDragOver(false);
  }

  // Cmd/Ctrl-V a file from the OS clipboard (works for files copied
  // from Finder/Explorer on most browsers).
  useEffect(() => {
    function onPaste(e) {
      if (busy || file) return;
      const items = e.clipboardData?.files;
      if (items && items.length) chooseFile(items[0]);
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [busy, file, chooseFile]);

  /* --------------- cancel / cleanup on unmount --------------- */
  useEffect(() => {
    return () => {
      if (xhrRef.current) { try { xhrRef.current.abort(); } catch { } }
      if (pollRef.current) clearTimeout(pollRef.current);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* --------------- transcode-status polling --------------- */
  const pollStatus = useCallback((id, startedAt) => {
    const token = localStorage.getItem("streamly.token");
    const elapsed = Date.now() - startedAt;
    if (elapsed > POLL_MAX_MS) {
      setErr("Still processing — check back later in My Videos.");
      setPhase("");
      return;
    }
    gql(
      `query VideoStatus($id: ID!) {
         video(id: $id) {
           id title status thumbnailUrl durationSeconds isShort
         }
       }`,
      { id },
      token
    )
      .then((data) => {
        const v = data?.video;
        if (!v) return;
        setCreatedVideo((prev) => ({ ...(prev || {}), ...v }));
        if (v.status === "ready") {
          setPhase("ready");
          return;
        }
        if (v.status === "failed") {
          setErr("Transcoding failed. Please try a different file.");
          setPhase("");
          return;
        }
        pollRef.current = setTimeout(() => pollStatus(id, startedAt), POLL_MS);
      })
      .catch(() => {
        // Network blip — keep trying.
        pollRef.current = setTimeout(() => pollStatus(id, startedAt), POLL_MS);
      });
  }, []);

  /* --------------- the upload pipeline itself --------------- */
  async function submit(e) {
    e?.preventDefault();
    setErr(null);
    if (!file) return setErr("Please choose a video file.");
    if (!meta.title.trim()) return setErr("Please enter a title.");
    const token = localStorage.getItem("streamly.token");
    if (!token) return setErr("You must be signed in as a creator.");

    setBusy(true);
    setProgress(0);
    setUploadStats({ loaded: 0, total: file.size, rate: 0, eta: 0 });

    try {
      // ---- Phase 1: pre-signed URL --------------------------------
      setPhase("presign");
      const { presignUpload } = await gql(
        `mutation Presign($input: PresignUploadInput!) {
           presignUpload(input: $input) { url key expiresIn }
         }`,
        {
          input: {
            filename: file.name,
            contentType: file.type || "video/mp4",
            sizeBytes: file.size,
          },
        },
        token
      );

      // ---- Phase 2: direct PUT with progress + speed/ETA ---------
      setPhase("upload");
      let lastTick = Date.now();
      let lastLoaded = 0;
      // Exponential moving average smooths out network jitter so the
      // ETA doesn't flicker every 100 ms.
      let smoothedRate = 0;

      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;
        xhr.open("PUT", presignUpload.url);
        xhr.setRequestHeader("Content-Type", file.type || "video/mp4");
        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable) return;
          const now = Date.now();
          const dt = (now - lastTick) / 1000;
          if (dt >= 0.25) {
            const instant = (ev.loaded - lastLoaded) / Math.max(dt, 0.001);
            smoothedRate = smoothedRate ? smoothedRate * 0.7 + instant * 0.3 : instant;
            lastTick = now;
            lastLoaded = ev.loaded;
            const remaining = ev.total - ev.loaded;
            const eta = smoothedRate > 0 ? remaining / smoothedRate : 0;
            setUploadStats({ loaded: ev.loaded, total: ev.total, rate: smoothedRate, eta });
          }
          setProgress(Math.round((ev.loaded / ev.total) * 100));
        };
        xhr.onload = () => {
          xhrRef.current = null;
          if (xhr.status < 300) {
            setProgress(100);
            resolve();
          } else {
            reject(new Error(`Upload failed (HTTP ${xhr.status})`));
          }
        };
        xhr.onerror = () => {
          xhrRef.current = null;
          reject(new Error("Network error during upload"));
        };
        xhr.onabort = () => {
          xhrRef.current = null;
          reject(new Error("Upload cancelled"));
        };
        xhr.send(file);
      });

      // ---- Phase 3: register metadata, kick off transcoder --------
      setPhase("register");
      const tags = meta.tags
        ? meta.tags.split(",").map((t) => t.trim()).filter(Boolean)
        : [];
      const { createVideo } = await gql(
        `mutation Create($input: CreateVideoInput!) {
           createVideo(input: $input) {
             id title status thumbnailUrl durationSeconds isShort
           }
         }`,
        {
          input: {
            s3Key: presignUpload.key,
            title: meta.title.trim(),
            description: meta.description,
            tags,
            category: meta.category,
            visibility: meta.visibility,
            isShort: meta.isShort,
          },
        },
        token
      );
      setCreatedVideo(createVideo);

      // ---- Phase 4: poll until ready ------------------------------
      setPhase("polling");
      pollStatus(createVideo.id, Date.now());
    } catch (e) {
      setErr(e.message);
      setPhase("");
    } finally {
      setBusy(false);
    }
  }

  function cancelUpload() {
    if (xhrRef.current) {
      try { xhrRef.current.abort(); } catch { }
    }
  }

  function resetAll() {
    if (pollRef.current) clearTimeout(pollRef.current);
    pollRef.current = null;
    if (xhrRef.current) { try { xhrRef.current.abort(); } catch { } }
    clearPreview();
    setFile(null);
    setProgress(0);
    setUploadStats({ loaded: 0, total: 0, rate: 0, eta: 0 });
    setMeta({
      title: "",
      description: "",
      tags: "",
      category: "general",
      visibility: "public",
      isShort: false,
      isShortAuto: false,
    });
    setCreatedVideo(null);
    setErr(null);
    setPhase("");
    setSavedAt(null);
  }

  /* --------------- live-edit metadata while transcoding --------- */
  // After the row exists, the creator can patch its title/description
  // even before processing finishes. We debounce to avoid hammering.
  const debouncedSave = useMemo(() => {
    let t = null;
    return (patch) => {
      if (!createdVideo?.id) return;
      const token = localStorage.getItem("streamly.token");
      if (!token) return;
      clearTimeout(t);
      t = setTimeout(async () => {
        setSavingMeta(true);
        try {
          await gql(
            `mutation Patch($id: ID!, $input: UpdateVideoInput!) {
               updateVideo(id: $id, input: $input) { id title }
             }`,
            { id: createdVideo.id, input: patch },
            token
          );
          setSavedAt(Date.now());
        } catch (e) {
          // Non-fatal — show inline but don't disrupt the polling UI.
          setErr(`Could not save changes: ${e.message}`);
        } finally {
          setSavingMeta(false);
        }
      }, 800);
    };
  }, [createdVideo?.id]);

  /* --------------- render ---------------------------------------- */
  const showProcessing = phase === "polling" || phase === "ready";
  const titleCount = meta.title.length;
  const descCount = meta.description.length;

  return (
    <div className="upload-wrap">
      <div className="upload-header">
        <h1>Upload a video</h1>
        <p className="upload-sub">
          Drop a file below or paste one from Finder/Explorer with{" "}
          <kbd>⌘</kbd>+<kbd>V</kbd>. Bytes go straight to storage — they never
          touch our app servers.
        </p>
      </div>

      <StepBar phase={phase} hasFile={!!file} />

      <form className="upload-card" onSubmit={submit}>
        {/* ---------------- Drop zone + preview --------------------- */}
        {!file ? (
          <div
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
            tabIndex={0}
            role="button"
            aria-label="Choose a video file or drag and drop"
            className={`drop-zone ${dragOver ? "is-drag" : ""}`}
          >
            <input
              ref={fileRef}
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => chooseFile(e.target.files?.[0])}
            />
            <div className="drop-icon">🎬</div>
            <div className="drop-title">
              {dragOver ? "Drop to upload" : "Drag a video here"}
            </div>
            <div className="drop-sub">
              or <span className="drop-link">click to browse</span> • MP4, MOV,
              MKV, WebM • up to {humanBytes(MAX_BYTES)}
            </div>
          </div>
        ) : (
          <div className="file-preview">
            <video
              ref={previewVideoRef}
              src={previewUrl}
              onLoadedMetadata={onPreviewMeta}
              muted
              playsInline
              controls
              className="file-preview-video"
            />
            <div className="file-preview-body">
              <div className="file-name" title={file.name}>{file.name}</div>
              <div className="file-stats">
                <span>{humanBytes(file.size)}</span>
                {fileMeta.duration > 0 && (
                  <>
                    <span className="dot">•</span>
                    <span>{formatDuration(fileMeta.duration)}</span>
                  </>
                )}
                {fileMeta.width > 0 && (
                  <>
                    <span className="dot">•</span>
                    <span>{fileMeta.width}×{fileMeta.height}</span>
                  </>
                )}
              </div>
              {meta.isShortAuto && meta.isShort && (
                <div className="file-hint">
                  ⚡ Auto-detected as a Short ({fileMeta.duration <= 60 ? "≤60s" : "vertical"})
                </div>
              )}
              {!busy && !createdVideo && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={resetAll}
                >
                  Replace file
                </button>
              )}
            </div>
          </div>
        )}

        {/* ---------------- Metadata form -------------------------- */}
        <div className="form-row">
          <div className="row-label-line">
            <label htmlFor="up-title">Title</label>
            <span className={`char-count ${titleCount > TITLE_MAX ? "over" : ""}`}>
              {titleCount}/{TITLE_MAX}
            </span>
          </div>
          <input
            id="up-title"
            required
            maxLength={TITLE_MAX}
            value={meta.title}
            onChange={(e) => {
              setMeta({ ...meta, title: e.target.value });
              if (createdVideo) debouncedSave({ title: e.target.value });
            }}
            placeholder="Give it a catchy title"
          />
        </div>

        <div className="form-row">
          <div className="row-label-line">
            <label htmlFor="up-desc">Description</label>
            <span className={`char-count ${descCount > DESC_MAX ? "over" : ""}`}>
              {descCount}/{DESC_MAX}
            </span>
          </div>
          <textarea
            id="up-desc"
            rows={4}
            maxLength={DESC_MAX}
            value={meta.description}
            onChange={(e) => {
              setMeta({ ...meta, description: e.target.value });
              if (createdVideo) debouncedSave({ description: e.target.value });
            }}
            placeholder="Tell viewers about your video"
          />
        </div>

        <div className="form-row">
          <label htmlFor="up-tags">
            Tags <span className="hint">(comma separated)</span>
          </label>
          <input
            id="up-tags"
            value={meta.tags}
            onChange={(e) => {
              setMeta({ ...meta, tags: e.target.value });
              if (createdVideo) {
                const tags = e.target.value
                  ? e.target.value.split(",").map((t) => t.trim()).filter(Boolean)
                  : [];
                debouncedSave({ tags });
              }
            }}
            placeholder="tutorial, react, microfrontends"
          />
        </div>

        <div className="form-grid-2">
          <div className="form-row">
            <label htmlFor="up-cat">Category</label>
            <select
              id="up-cat"
              value={meta.category}
              onChange={(e) => {
                setMeta({ ...meta, category: e.target.value });
                if (createdVideo) debouncedSave({ category: e.target.value });
              }}
            >
              <option value="general">General</option>
              <option value="tech">Tech</option>
              <option value="music">Music</option>
              <option value="gaming">Gaming</option>
              <option value="education">Education</option>
            </select>
          </div>
          <div className="form-row">
            <label htmlFor="up-vis">Visibility</label>
            <select
              id="up-vis"
              value={meta.visibility}
              onChange={(e) => {
                setMeta({ ...meta, visibility: e.target.value });
                if (createdVideo) debouncedSave({ visibility: e.target.value });
              }}
            >
              <option value="public">Public</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
          </div>
        </div>

        <label className={`shorts-toggle ${meta.isShort ? "is-on" : ""}`}>
          <input
            type="checkbox"
            checked={meta.isShort}
            onChange={(e) => {
              setMeta({ ...meta, isShort: e.target.checked, isShortAuto: false });
              if (createdVideo) debouncedSave({ isShort: e.target.checked });
            }}
          />
          <span className="shorts-toggle-body">
            <strong>📱 Publish as a Short</strong>
            <span className="hint">
              Vertical clips under 60 seconds get auto-flagged. Toggle this to
              force the Shorts feed.
            </span>
          </span>
        </label>

        {/* ---------------- Progress / status ---------------------- */}
        {busy && phase === "upload" && (
          <div className="upload-progress">
            <div className="progress-rail">
              <div className="progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <div className="progress-stats">
              <span>
                <strong>{progress}%</strong> · {humanBytes(uploadStats.loaded)} /{" "}
                {humanBytes(uploadStats.total)}
              </span>
              <span>
                {humanRate(uploadStats.rate)} · {humanEta(uploadStats.eta)}
              </span>
            </div>
          </div>
        )}

        {busy && phase === "presign" && (
          <div className="upload-status">Requesting upload URL…</div>
        )}
        {busy && phase === "register" && (
          <div className="upload-status">Registering video…</div>
        )}

        {showProcessing && createdVideo && (
          <div className="processing-card">
            <div className="processing-thumb">
              {createdVideo.thumbnailUrl ? (
                <img src={createdVideo.thumbnailUrl} alt="" />
              ) : (
                <div className="processing-thumb-spin">
                  <div className="spinner" />
                </div>
              )}
            </div>
            <div className="processing-body">
              <div className="processing-title">
                {createdVideo.status === "ready" ? "🎉 Ready to watch" : "Processing…"}
              </div>
              <div className="processing-sub">
                {createdVideo.status === "ready"
                  ? "Transcoding finished — your video is live."
                  : createdVideo.status === "processing"
                    ? "Generating 360p/720p/1080p renditions + HLS playlist"
                    : "Queued for the transcoder pool"}
              </div>
              {savingMeta && <div className="saving-pill">Saving…</div>}
              {!savingMeta && savedAt && phase !== "ready" && (
                <div className="saving-pill saved">Saved ✓</div>
              )}
              {createdVideo.status === "ready" && (
                <div className="processing-actions">
                  <a className="btn btn-primary" href={`/watch/${createdVideo.id}`}>
                    Watch now
                  </a>
                  <button type="button" className="btn" onClick={resetAll}>
                    Upload another
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {err && <div className="form-error">{err}</div>}

        {/* ---------------- Action row ----------------------------- */}
        {!createdVideo && (
          <div className="upload-actions">
            {busy && phase === "upload" ? (
              <button type="button" className="btn btn-danger" onClick={cancelUpload}>
                Cancel upload
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={resetAll}
                disabled={busy || (!file && !meta.title)}
              >
                Reset
              </button>
            )}
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !file || !meta.title.trim()}
            >
              {busy ? "Uploading…" : "Publish"}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
