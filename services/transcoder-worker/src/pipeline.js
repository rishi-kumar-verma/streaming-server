const fs = require("fs");
const path = require("path");
const ffmpeg = require("fluent-ffmpeg");

// ---------------------------------------------------------------------
// Bind fluent-ffmpeg to the static binaries shipped via npm. This means
// `npm install` is enough — no system Homebrew/apt install required.
//
// We still honour FFMPEG_PATH / FFPROBE_PATH if explicitly set, so a
// production deploy can point at distro packages or a custom build.
// ---------------------------------------------------------------------
function resolveBinary(envVar, installerPkg, name) {
  const fromEnv = process.env[envVar];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  try {
    return require(installerPkg).path;
  } catch (err) {
    throw new Error(
      `Could not locate ${name}. Either set ${envVar} to an absolute path ` +
      `or run \`npm install\` so the bundled ${installerPkg} package is available.`
    );
  }
}

ffmpeg.setFfmpegPath(resolveBinary("FFMPEG_PATH", "@ffmpeg-installer/ffmpeg", "ffmpeg"));
ffmpeg.setFfprobePath(resolveBinary("FFPROBE_PATH", "@ffprobe-installer/ffprobe", "ffprobe"));

/**
 * Adaptive-bitrate ladder. Each rendition produces its own variant
 * playlist; a master playlist references them all.
 */
const RENDITIONS = [
  { name: "360p", height: 360, bitrate: 800, maxrate: 856, bufsize: 1200 },
  { name: "720p", height: 720, bitrate: 2800, maxrate: 2996, bufsize: 4200 },
  { name: "1080p", height: 1080, bitrate: 5000, maxrate: 5350, bufsize: 7500 },
];

/**
 * Run the full transcode pipeline:
 *   1. ffprobe → duration
 *   2. ffmpeg → JPG thumbnail at 5s
 *   3. ffmpeg → HLS variant per rendition
 *   4. write master.m3u8
 *
 * Returns { durationSeconds, renditions }.
 */
async function transcodeVideo({ source, outDir, videoId }) {
  fs.mkdirSync(outDir, { recursive: true });

  const durationSeconds = await probeDuration(source);
  await renderThumbnail(source, path.join(outDir, "thumbnail.jpg"));

  for (const r of RENDITIONS) {
    const variantDir = path.join(outDir, r.name);
    fs.mkdirSync(variantDir, { recursive: true });
    await renderRendition(source, variantDir, r);
  }

  fs.writeFileSync(path.join(outDir, "master.m3u8"), buildMaster(RENDITIONS));

  return {
    durationSeconds,
    renditions: RENDITIONS.map((r) => ({ name: r.name, height: r.height, bitrate: r.bitrate })),
  };
}

function probeDuration(source) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(source, (err, data) => {
      if (err) return reject(err);
      resolve(Math.round(data.format?.duration || 0));
    });
  });
}

function renderThumbnail(source, dest) {
  return new Promise((resolve, reject) => {
    ffmpeg(source)
      .on("end", resolve)
      .on("error", reject)
      .screenshots({
        count: 1,
        timemarks: ["5"],
        filename: path.basename(dest),
        folder: path.dirname(dest),
        size: "1280x720",
      });
  });
}

function renderRendition(source, variantDir, r) {
  return new Promise((resolve, reject) => {
    ffmpeg(source)
      .videoCodec("libx264")
      .audioCodec("aac")
      .outputOptions([
        `-vf scale=-2:${r.height}`,
        `-b:v ${r.bitrate}k`,
        `-maxrate ${r.maxrate}k`,
        `-bufsize ${r.bufsize}k`,
        "-preset veryfast",
        "-g 48",
        "-sc_threshold 0",
        "-hls_time 6",
        "-hls_playlist_type vod",
        `-hls_segment_filename ${path.join(variantDir, "seg_%03d.ts")}`,
      ])
      .output(path.join(variantDir, "index.m3u8"))
      .on("end", resolve)
      .on("error", reject)
      .run();
  });
}

function buildMaster(renditions) {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  for (const r of renditions) {
    const width = Math.round((r.height * 16) / 9);
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${r.bitrate * 1000},RESOLUTION=${width}x${r.height}`
    );
    lines.push(`${r.name}/index.m3u8`);
  }
  return lines.join("\n") + "\n";
}

module.exports = { transcodeVideo, RENDITIONS };
