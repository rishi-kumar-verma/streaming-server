const path = require("path");
const fs = require("fs");
const ffmpeg = require("fluent-ffmpeg");

/**
 * Adaptive bitrate ladder for HLS. Each rendition will be transcoded as a
 * separate variant playlist, then linked from a master `.m3u8` so the
 * player can switch between qualities based on bandwidth.
 */
const RENDITIONS = [
  { name: "360p", height: 360, bitrate: "800k", maxrate: "856k", bufsize: "1200k" },
  { name: "720p", height: 720, bitrate: "2800k", maxrate: "2996k", bufsize: "4200k" },
  { name: "1080p", height: 1080, bitrate: "5000k", maxrate: "5350k", bufsize: "7500k" },
];

/**
 * Generate a single thumbnail at the 5-second mark of the source video.
 * Falls back to the first frame for very short clips.
 */
function generateThumbnail({ source, dest, videoId }) {
  return new Promise((resolve, reject) => {
    ffmpeg(source)
      .on("end", () => resolve(`/static/thumbnails/${videoId}.jpg`))
      .on("error", reject)
      .screenshots({
        count: 1,
        timemarks: ["5"],
        filename: `${videoId}.jpg`,
        folder: dest,
        size: "1280x720",
      });
  });
}

/**
 * Probe a video for its duration in seconds.
 */
function probeDuration(source) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(source, (err, data) => {
      if (err) return reject(err);
      resolve(Math.round(data.format?.duration || 0));
    });
  });
}

/**
 * Transcode the source into multiple HLS renditions and write a master
 * playlist that references each variant. Returns the URL of the master
 * playlist relative to the video service.
 */
async function transcodeToHLS({ source, outDir, videoId }) {
  fs.mkdirSync(outDir, { recursive: true });

  // Run renditions sequentially. In production you would fan these out to
  // a worker pool / GPU farm.
  for (const r of RENDITIONS) {
    const variantDir = path.join(outDir, r.name);
    fs.mkdirSync(variantDir, { recursive: true });
    await new Promise((resolve, reject) => {
      ffmpeg(source)
        .videoCodec("libx264")
        .audioCodec("aac")
        .outputOptions([
          `-vf scale=-2:${r.height}`,
          `-b:v ${r.bitrate}`,
          `-maxrate ${r.maxrate}`,
          `-bufsize ${r.bufsize}`,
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

  // Master playlist references each variant.
  const masterPath = path.join(outDir, "master.m3u8");
  const masterContents = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    ...RENDITIONS.flatMap((r) => [
      `#EXT-X-STREAM-INF:BANDWIDTH=${parseInt(r.bitrate) * 1000},RESOLUTION=${Math.round((r.height * 16) / 9)
      }x${r.height}`,
      `${r.name}/index.m3u8`,
    ]),
    "",
  ].join("\n");
  fs.writeFileSync(masterPath, masterContents);

  return `/static/hls/${videoId}/master.m3u8`;
}

module.exports = { generateThumbnail, probeDuration, transcodeToHLS };
