require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const os = require("os");
const fs = require("fs");
const path = require("path");

const {
  createLogger,
  createKafka,
  createProducer,
  createConsumer,
  TOPICS,
  getObjectStream,
  putObject,
  cacheInvalidate,
} = require("@streaming/shared");

const { transcodeVideo } = require("./pipeline");

const log = createLogger("transcoder-worker");

async function bootstrap() {
  const kafka = createKafka("transcoder-worker");
  const producer = await createProducer(kafka, "transcoder-worker");
  log.info("Kafka producer ready");

  // Workers form a single consumer group so each Kafka partition is
  // processed by exactly one worker. Add more replicas to scale out.
  await createConsumer(kafka, {
    groupId: "transcoder-workers",
    topics: [TOPICS.VIDEO_UPLOADED],
    handler: async (msg) => {
      const { payload } = msg;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `tx-${payload.id}-`));
      try {
        log.info({ videoId: payload.id }, "starting transcode");

        // Pull the original from S3 to local temp.
        const srcPath = path.join(tmpDir, "source");
        await streamToFile(await getObjectStream(payload.s3Key), srcPath);

        // Transcode → HLS + thumbnail in `tmpDir/output`.
        const outDir = path.join(tmpDir, "output");
        const result = await transcodeVideo({
          source: srcPath,
          outDir,
          videoId: payload.id,
        });

        // Upload every generated file to S3 under hls/<videoId>/...
        await uploadDirToS3(outDir, payload.id);

        // Bust read-side caches.
        await cacheInvalidate(`video:${payload.id}`).catch(() => { });
        await cacheInvalidate(`feed:*`).catch(() => { });

        // Tell the rest of the world we're done.
        await producer.emit(
          TOPICS.VIDEO_TRANSCODED,
          "VideoTranscoded",
          {
            id: payload.id,
            creatorId: payload.creatorId,
            creatorUsername: payload.creatorUsername,
            title: payload.title,
            tags: payload.tags,
            category: payload.category,
            durationSeconds: result.durationSeconds,
            renditions: result.renditions,
            hlsKey: `${process.env.S3_HLS_PREFIX || "hls/"}${payload.id}/master.m3u8`,
            thumbnailKey: `${process.env.S3_THUMBNAIL_PREFIX || "thumbnails/"}${payload.id}.jpg`,
            // Pass-through so downstream read-models (video-service,
            // recommendation-service) can index the Shorts flag without
            // a second round-trip.
            isShort: !!payload.isShort,
          },
          payload.id
        );

        log.info({ videoId: payload.id }, "transcode complete");
      } catch (err) {
        log.error({ err: err.message, videoId: payload.id }, "transcode failed");
        // Surface failure so the video service can mark it failed and so
        // the notification service can ping the uploader. We pass through
        // creatorId + title so the notification body has useful context.
        await producer.emit(
          TOPICS.VIDEO_TRANSCODED,
          "VideoTranscodeFailed",
          {
            id: payload.id,
            creatorId: payload.creatorId,
            creatorUsername: payload.creatorUsername,
            title: payload.title,
            error: err.message,
          },
          payload.id
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    dlqProducer: producer,
  });

  log.info("transcoder-worker ready");

  process.on("SIGINT", async () => {
    await producer.disconnect();
    process.exit(0);
  });
}

function streamToFile(readable, destPath) {
  return new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(destPath);
    readable.pipe(ws);
    ws.on("finish", resolve);
    ws.on("error", reject);
    readable.on("error", reject);
  });
}

async function uploadDirToS3(dir, videoId) {
  const hlsPrefix = process.env.S3_HLS_PREFIX || "hls/";
  const thumbPrefix = process.env.S3_THUMBNAIL_PREFIX || "thumbnails/";

  async function walk(currentDir, relative = "") {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(currentDir, e.name);
      const rel = relative ? `${relative}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(full, rel);
      } else if (e.name === "thumbnail.jpg") {
        await putObject({
          key: `${thumbPrefix}${videoId}.jpg`,
          body: fs.readFileSync(full),
          contentType: "image/jpeg",
          cacheControl: "public, max-age=604800",
        });
      } else {
        const ext = path.extname(e.name);
        const isManifest = ext === ".m3u8";
        await putObject({
          key: `${hlsPrefix}${videoId}/${rel}`,
          body: fs.readFileSync(full),
          contentType: isManifest ? "application/vnd.apple.mpegurl" : "video/mp2t",
          // Manifests change as the playlist grows; segments are immutable.
          cacheControl: isManifest
            ? "public, max-age=10, s-maxage=10"
            : "public, max-age=31536000, immutable",
        });
      }
    }
  }
  await walk(dir);
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start transcoder-worker");
  process.exit(1);
});
