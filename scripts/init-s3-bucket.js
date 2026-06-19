/* eslint-disable no-console */
/**
 * Bootstraps the S3 bucket used for video storage. Idempotent — safe to
 * re-run. Targets LocalStack by default but works against real AWS when
 * `S3_ENDPOINT` is unset.
 *
 * Also installs a public-read bucket policy on the `hls/` and
 * `thumbnails/` prefixes so the CDN can pull from S3 without signed
 * requests (origin access in production should use OAI/OAC instead).
 *
 * If STORAGE_DRIVER=local, this script exits cleanly without touching
 * S3 — the local driver doesn't need any bucket at all.
 */
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });

const driver = (process.env.STORAGE_DRIVER || "s3").toLowerCase();
if (driver === "local" || driver === "fs" || driver === "filesystem") {
  console.log(`ℹ️  STORAGE_DRIVER=${driver}: skipping S3 bucket bootstrap (local driver).`);
  process.exit(0);
}

const {
  S3Client,
  CreateBucketCommand,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  HeadBucketCommand,
} = require("@aws-sdk/client-s3");

const BUCKET = process.env.S3_BUCKET || "streaming-videos";

async function main() {
  const s3 = new S3Client({
    region: process.env.AWS_REGION || "us-east-1",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || "test",
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "test",
    },
  });

  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
    console.log(`✅ Bucket "${BUCKET}" already exists.`);
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    console.log(`✅ Created bucket "${BUCKET}".`);
  }

  await s3.send(
    new PutBucketCorsCommand({
      Bucket: BUCKET,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedHeaders: ["*"],
            AllowedMethods: ["GET", "HEAD", "PUT", "POST"],
            AllowedOrigins: ["*"],
            ExposeHeaders: ["ETag"],
            MaxAgeSeconds: 3000,
          },
        ],
      },
    })
  );

  // Allow the local edge cache (and CloudFront in prod) to read playable
  // assets without authentication. Originals stay private.
  const policy = {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "PublicReadHLSAndThumbs",
        Effect: "Allow",
        Principal: "*",
        Action: ["s3:GetObject"],
        Resource: [
          `arn:aws:s3:::${BUCKET}/${process.env.S3_HLS_PREFIX || "hls/"}*`,
          `arn:aws:s3:::${BUCKET}/${process.env.S3_THUMBNAIL_PREFIX || "thumbnails/"}*`,
        ],
      },
    ],
  };
  try {
    await s3.send(new PutBucketPolicyCommand({ Bucket: BUCKET, Policy: JSON.stringify(policy) }));
    console.log("✅ Applied public-read policy to hls/ and thumbnails/");
  } catch (err) {
    console.warn("⚠️  Bucket policy not applied:", err.message);
  }
}

main().catch((err) => {
  console.error("❌ S3 bootstrap failed", err);
  process.exit(1);
});
