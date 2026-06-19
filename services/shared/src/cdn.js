const crypto = require("crypto");
const fs = require("fs");

/**
 * Resolve the public CDN URL for a storage key.
 *
 * Two modes:
 *   - STORAGE_DRIVER=s3 (default): URLs point at the CDN / edge cache
 *     that fronts the bucket — `https://cdn.example.com/<key>` or
 *     `http://localhost:8088/<key>` in dev.
 *   - STORAGE_DRIVER=local: URLs point at the video-service's
 *     `/media/<key>` route. No edge cache or LocalStack required.
 */
function isLocalDriver() {
  const v = (process.env.STORAGE_DRIVER || "s3").toLowerCase();
  return v === "local" || v === "fs" || v === "filesystem";
}

function cdnUrlForKey(key) {
  if (!key) return null;
  if (isLocalDriver()) {
    const base = (process.env.VIDEO_PUBLIC_BASE_URL || "http://localhost:4002").replace(/\/$/, "");
    const encoded = String(key).split("/").map(encodeURIComponent).join("/");
    return `${base}/media/${encoded.replace(/^\//, "")}`;
  }
  const base = (process.env.CDN_BASE_URL || "http://localhost:8088").replace(/\/$/, "");
  return `${base}/${String(key).replace(/^\//, "")}`;
}

/**
 * Sign a CDN URL for short-lived playback access.
 *
 * Modes:
 *  - **Local driver**: returns the unsigned `/media/<key>` URL. There is
 *    no untrusted edge in front of us, so an HMAC layer would be
 *    pointless — the video-service can enforce auth in-process if
 *    needed.
 *  - **CloudFront**: when CDN_KEY_PAIR_ID + CDN_PRIVATE_KEY_PATH are
 *    set, issues a canned-policy CloudFront signature.
 *  - **HMAC fallback (dev S3)**: signs `<expires>:<path>` with
 *    JWT_SECRET so the nginx edge cache can validate `?sig=...&exp=...`.
 *
 * All signed flavours expire at a fixed unix timestamp.
 */
function signCdnUrl(key, ttlSeconds) {
  const url = cdnUrlForKey(key);
  if (!url) return null;
  if (isLocalDriver()) return url;

  const ttl = ttlSeconds || parseInt(process.env.CDN_SIGNED_URL_TTL || "3600", 10);
  const expires = Math.floor(Date.now() / 1000) + ttl;

  if (process.env.CDN_KEY_PAIR_ID && process.env.CDN_PRIVATE_KEY_PATH) {
    return cloudfrontCannedSignedUrl(url, expires);
  }

  // Dev: HMAC-SHA256 of "<expires>:<path>" with JWT_SECRET.
  const path = new URL(url).pathname;
  const sig = crypto
    .createHmac("sha256", process.env.JWT_SECRET || "dev-secret")
    .update(`${expires}:${path}`)
    .digest("hex");
  return `${url}?exp=${expires}&sig=${sig}`;
}

function cloudfrontCannedSignedUrl(url, expires) {
  const policy = JSON.stringify({
    Statement: [
      {
        Resource: url,
        Condition: { DateLessThan: { "AWS:EpochTime": expires } },
      },
    ],
  });
  const privateKey = fs.readFileSync(process.env.CDN_PRIVATE_KEY_PATH, "utf8");
  const signer = crypto.createSign("RSA-SHA1");
  signer.update(policy);
  const signature = signer.sign(privateKey, "base64");

  // CloudFront URL-safe base64 alphabet
  const safe = (s) => s.replace(/\+/g, "-").replace(/=/g, "_").replace(/\//g, "~");

  return (
    `${url}?Expires=${expires}` +
    `&Signature=${safe(signature)}` +
    `&Key-Pair-Id=${process.env.CDN_KEY_PAIR_ID}`
  );
}

/**
 * Verify a dev HMAC signature attached by `signCdnUrl`. Real CloudFront
 * signatures are validated by CloudFront itself, not by us.
 */
function verifyCdnSignature(pathWithQuery) {
  const u = new URL(pathWithQuery, "http://x");
  const expires = parseInt(u.searchParams.get("exp") || "0", 10);
  const sig = u.searchParams.get("sig") || "";
  if (!expires || !sig) return false;
  if (Math.floor(Date.now() / 1000) >= expires) return false;
  const expected = crypto
    .createHmac("sha256", process.env.JWT_SECRET || "dev-secret")
    .update(`${expires}:${u.pathname}`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

module.exports = { cdnUrlForKey, signCdnUrl, verifyCdnSignature };
