/* eslint-disable no-empty */
/**
 * Filesystem-backed storage driver — used when STORAGE_DRIVER=local.
 *
 * Implements the same surface area as `s3.js` so the rest of the code
 * (video-service, transcoder-worker, CDN helpers) doesn't have to know
 * which driver is active.
 *
 * Layout under LOCAL_STORAGE_ROOT (defaults to `<repo>/.storage`):
 *
 *   originals/<ownerId>/<ts>-<filename>     ← raw uploads
 *   hls/<videoId>/master.m3u8               ← HLS manifests
 *   hls/<videoId>/<rendition>/seg_NNN.ts    ← HLS segments
 *   thumbnails/<videoId>.jpg                ← poster frames
 *
 * Each file gets a sibling `.meta.json` with the original Content-Type
 * and Cache-Control so `GET /media/*` can replay them on read.
 *
 * `createUploadUrl` returns a URL pointing at the video-service's
 * `PUT /uploads/raw/*` endpoint, with a short-lived HMAC signature in
 * the query string. The same browser code that handles S3 pre-signed
 * URLs works unchanged.
 */
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

// ---------------------------------------------------------------------
// Storage root — anchored to this file's directory so it doesn't drift
// when individual services run from their own cwd via npm workspaces.
// services/shared/src/<this> → ../../../ = repo root.
// ---------------------------------------------------------------------
function defaultRoot() {
  return path.resolve(__dirname, "..", "..", "..", ".storage");
}
const ROOT = path.resolve(process.env.LOCAL_STORAGE_ROOT || defaultRoot());

function safeJoin(key) {
  if (typeof key !== "string" || !key) throw new Error("Invalid key");
  const cleaned = key.replace(/^\/+/, "").replace(/\\/g, "/");
  const target = path.resolve(ROOT, cleaned);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    throw new Error(`Path traversal blocked: ${key}`);
  }
  return target;
}

function ensureParent(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

// ---------------------------------------------------------------------
// HMAC signing for pre-signed PUT URLs. Same trick CloudFront / S3 do:
// the URL itself is the credential, expires after UPLOAD_URL_TTL.
// ---------------------------------------------------------------------
function secret() {
  return process.env.JWT_SECRET || "dev-secret";
}

function signKey(key, expires) {
  return crypto
    .createHmac("sha256", secret())
    .update(`${expires}:upload:${key}`)
    .digest("hex");
}

function verifyKeySignature(key, expires, sig) {
  const exp = Number(expires);
  if (!exp || Math.floor(Date.now() / 1000) >= exp) return false;
  const expected = signKey(key, exp);
  if (typeof sig !== "string" || sig.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
// Public surface — mirrors s3.js
// ---------------------------------------------------------------------
async function createUploadUrl({ filename, contentType, ownerId }) {
  const safe = String(filename).replace(/[^a-z0-9.\-_]/gi, "_");
  const key = `${process.env.S3_UPLOAD_PREFIX || "originals/"}${ownerId}/${Date.now()}-${safe}`;
  const ttl = parseInt(process.env.UPLOAD_URL_TTL || "900", 10);
  const expires = Math.floor(Date.now() / 1000) + ttl;
  const sig = signKey(key, expires);
  const base = (process.env.VIDEO_PUBLIC_BASE_URL || "http://localhost:4002").replace(/\/$/, "");

  // Don't URL-encode forward slashes — the route uses a wildcard.
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  const url = `${base}/uploads/raw/${encoded}?exp=${expires}&sig=${sig}`;

  return {
    url,
    key,
    headers: { "Content-Type": contentType || "application/octet-stream" },
    expiresIn: ttl,
  };
}

async function createDownloadUrl(key /* , ttlSeconds */) {
  const base = (process.env.VIDEO_PUBLIC_BASE_URL || "http://localhost:4002").replace(/\/$/, "");
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  return `${base}/media/${encoded}`;
}

async function putObject({ key, body, contentType, cacheControl }) {
  const target = safeJoin(key);
  ensureParent(target);
  const buf = Buffer.isBuffer(body)
    ? body
    : typeof body === "string"
      ? Buffer.from(body)
      : body;
  await fsp.writeFile(target, buf);
  await writeSidecar(target, { contentType, cacheControl });
}

async function getObjectStream(key) {
  const target = safeJoin(key);
  await fsp.access(target);
  return fs.createReadStream(target);
}

async function headObject(key) {
  const target = safeJoin(key);
  const stat = await fsp.stat(target);
  return { ContentLength: stat.size, LastModified: stat.mtime };
}

async function listPrefix(prefix) {
  const root = safeJoin(prefix);
  const acc = [];
  async function walk(dir, rel) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const child = path.join(dir, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(child, childRel);
      } else if (!e.name.endsWith(".meta.json")) {
        const cleanPrefix = prefix.replace(/\/$/, "");
        acc.push(cleanPrefix ? `${cleanPrefix}/${childRel}` : childRel);
      }
    }
  }
  await walk(root, "");
  return acc;
}

async function deletePrefix(prefix) {
  const keys = await listPrefix(prefix);
  for (const k of keys) await deleteObject(k);
  return keys.length;
}

async function deleteObject(key) {
  const target = safeJoin(key);
  try { await fsp.unlink(target); } catch { }
  try { await fsp.unlink(target + ".meta.json"); } catch { }
}

// ---------------------------------------------------------------------
// Local-only helpers, used by video-service to mount its own routes.
// They're not part of the s3.js contract, so callers using them must
// branch on STORAGE_DRIVER (or check for their existence).
// ---------------------------------------------------------------------

async function writeStreamToKey(key, stream, { contentType, cacheControl } = {}) {
  const target = safeJoin(key);
  ensureParent(target);
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(target);
    stream.on("error", reject);
    ws.on("error", reject);
    ws.on("finish", resolve);
    stream.pipe(ws);
  });
  await writeSidecar(target, { contentType, cacheControl });
}

async function readMetadata(key) {
  const target = safeJoin(key);
  try {
    const raw = await fsp.readFile(target + ".meta.json", "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function writeSidecar(targetPath, { contentType, cacheControl }) {
  const meta = {
    contentType: contentType || guessType(targetPath),
    cacheControl: cacheControl || guessCacheControl(targetPath),
  };
  await fsp.writeFile(targetPath + ".meta.json", JSON.stringify(meta));
}

function guessType(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".m3u8") return "application/vnd.apple.mpegurl";
  if (ext === ".ts") return "video/mp2t";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "application/octet-stream";
}

function guessCacheControl(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".ts") return "public, max-age=31536000, immutable";
  if (ext === ".m3u8") return "public, max-age=10";
  if (ext === ".jpg" || ext === ".jpeg" || ext === ".png" || ext === ".webp") {
    return "public, max-age=604800";
  }
  return "public, max-age=60";
}

module.exports = {
  driver: "local",
  // s3.js-compatible surface
  createUploadUrl,
  createDownloadUrl,
  putObject,
  getObjectStream,
  headObject,
  listPrefix,
  deletePrefix,
  deleteObject,
  S3_BUCKET: () => process.env.S3_BUCKET || "streaming-videos",
  // Local-only helpers
  verifyKeySignature,
  writeStreamToKey,
  readMetadata,
  safeJoin,
  STORAGE_ROOT: ROOT,
};
