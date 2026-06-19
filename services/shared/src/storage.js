/**
 * Storage driver dispatcher.
 *
 *   STORAGE_DRIVER=local   → filesystem-backed, no AWS dependency
 *   STORAGE_DRIVER=s3      → AWS S3 / LocalStack (default)
 *
 * The exported surface is identical between drivers, so application
 * code (`createUploadUrl`, `getObjectStream`, etc.) doesn't need to
 * branch on the active driver.
 *
 * Local-only helpers (`verifyKeySignature`, `writeStreamToKey`, …) are
 * also re-exported when the local driver is active; in S3 mode they
 * are simply absent, and any code that needs them must check
 * `getStorageDriver() === "local"` first.
 */
function pick() {
  const choice = (process.env.STORAGE_DRIVER || "s3").toLowerCase();
  if (choice === "local" || choice === "fs" || choice === "filesystem") {
    return require("./storage-local");
  }
  return require("./s3");
}

const impl = pick();

function getStorageDriver() {
  return impl.driver || "s3";
}

module.exports = {
  ...impl,
  getStorageDriver,
};
