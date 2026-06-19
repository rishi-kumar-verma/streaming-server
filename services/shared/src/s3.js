const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

let _client;

/**
 * Lazily-built singleton S3 client. Switches between LocalStack and real
 * AWS based on the presence of `S3_ENDPOINT`. Path-style addressing is
 * required for LocalStack and harmless for AWS.
 */
function getS3() {
  if (_client) return _client;
  _client = new S3Client({
    region: process.env.AWS_REGION || "us-east-1",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: String(process.env.S3_FORCE_PATH_STYLE || "true") === "true",
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || "test",
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "test",
    },
  });
  return _client;
}

const BUCKET = () => process.env.S3_BUCKET || "streaming-videos";

/**
 * Issue a pre-signed PUT URL the client can upload to directly. This
 * keeps large multipart bodies *off* our application servers — the
 * browser sends bytes straight to S3.
 *
 *   { url, key, headers } = await createUploadUrl({ filename, contentType })
 *
 * The caller stores `key` so it can be used to start transcoding once
 * the client confirms the upload completed.
 */
async function createUploadUrl({ filename, contentType, ownerId }) {
  const safe = filename.replace(/[^a-z0-9.\-_]/gi, "_");
  const key = `${process.env.S3_UPLOAD_PREFIX || "originals/"}${ownerId}/${Date.now()}-${safe}`;
  const cmd = new PutObjectCommand({
    Bucket: BUCKET(),
    Key: key,
    ContentType: contentType || "application/octet-stream",
    Metadata: { "owner-id": String(ownerId || "") },
  });
  const ttl = parseInt(process.env.UPLOAD_URL_TTL || "900", 10);
  const url = await getSignedUrl(getS3(), cmd, { expiresIn: ttl });
  return {
    url,
    key,
    headers: { "Content-Type": contentType || "application/octet-stream" },
    expiresIn: ttl,
  };
}

/** Pre-signed GET URL — used for short-lived authenticated downloads. */
async function createDownloadUrl(key, ttlSeconds = 3600) {
  const cmd = new GetObjectCommand({ Bucket: BUCKET(), Key: key });
  return getSignedUrl(getS3(), cmd, { expiresIn: ttlSeconds });
}

async function putObject({ key, body, contentType, cacheControl }) {
  await getS3().send(
    new PutObjectCommand({
      Bucket: BUCKET(),
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: cacheControl,
    })
  );
}

async function getObjectStream(key) {
  const out = await getS3().send(new GetObjectCommand({ Bucket: BUCKET(), Key: key }));
  return out.Body; // Node Readable
}

async function headObject(key) {
  return getS3().send(new HeadObjectCommand({ Bucket: BUCKET(), Key: key }));
}

async function listPrefix(prefix) {
  const out = await getS3().send(
    new ListObjectsV2Command({ Bucket: BUCKET(), Prefix: prefix })
  );
  return (out.Contents || []).map((o) => o.Key);
}

async function deletePrefix(prefix) {
  const keys = await listPrefix(prefix);
  if (!keys.length) return 0;
  await getS3().send(
    new DeleteObjectsCommand({
      Bucket: BUCKET(),
      Delete: { Objects: keys.map((Key) => ({ Key })) },
    })
  );
  return keys.length;
}

async function deleteObject(key) {
  await getS3().send(new DeleteObjectCommand({ Bucket: BUCKET(), Key: key }));
}

module.exports = {
  getS3,
  createUploadUrl,
  createDownloadUrl,
  putObject,
  getObjectStream,
  headObject,
  listPrefix,
  deletePrefix,
  deleteObject,
  S3_BUCKET: BUCKET,
};
