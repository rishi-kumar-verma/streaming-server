/**
 * Bootstrap (or promote) an admin user.
 *
 * Self-signup as admin is intentionally NOT exposed by the auth API —
 * the only way to create one is via this script. Run it once during
 * initial provisioning, then use the regular login form on
 * `/admin/login` with the credentials you supply here.
 *
 * Usage:
 *
 *   # Interactive
 *   node services/auth-service/scripts/create-admin.js
 *
 *   # Non-interactive (CI / Docker init)
 *   ADMIN_EMAIL=admin@streamly.dev \
 *   ADMIN_USERNAME=admin \
 *   ADMIN_PASSWORD='change-me-now-please' \
 *     node services/auth-service/scripts/create-admin.js
 *
 * Behaviour:
 *   - If a user with that email already exists, their role is upgraded
 *     to "admin" (password is NOT changed).
 *   - If no user exists, a new one is created with role=admin.
 *   - The script never logs the password.
 */
require("dotenv").config({
  path: require("path").resolve(__dirname, "../../../.env"),
});
const readline = require("readline");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");

const User = require("../src/models/User");

function prompt(question, { silent = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    if (silent) {
      // Hide keystrokes for the password prompt.
      const stdin = process.stdin;
      rl._writeToOutput = (s) => {
        if (s.trim() === question.trim()) rl.output.write(s);
      };
      stdin.on("data", () => rl.output.write("*"));
    }
    rl.question(question, (ans) => {
      rl.close();
      if (silent) process.stdout.write("\n");
      resolve(ans.trim());
    });
  });
}

async function main() {
  const email =
    process.env.ADMIN_EMAIL || (await prompt("Admin email: "));
  const username =
    process.env.ADMIN_USERNAME ||
    (await prompt("Admin username (3-32 chars): "));
  const password =
    process.env.ADMIN_PASSWORD ||
    (await prompt("Admin password (min 8 chars): ", { silent: true }));

  if (!email || !username || !password) {
    console.error("✘ All three of email/username/password are required.");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("✘ Password must be at least 8 characters.");
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_auth",
  });

  // Look up by EITHER email or username so we don't blow up on the
  // unique-index for the other field when one of them already exists
  // under a different account.
  const existing = await User.findOne({
    $or: [{ email: email.toLowerCase() }, { username }],
  });
  if (existing) {
    const promoted = existing.role !== "admin";
    if (promoted) {
      existing.role = "admin";
      await existing.save();
      console.log(
        `✔ Promoted existing account (email: ${existing.email}, ` +
        `username: ${existing.username}) to admin.`
      );
    } else {
      console.log(
        `ℹ  Account already exists as admin (email: ${existing.email}, ` +
        `username: ${existing.username}). Nothing to do.`
      );
    }
    if (existing.email !== email.toLowerCase() || existing.username !== username) {
      console.log(
        `  Note: you asked for email=${email} username=${username} but the ` +
        `account that matched has email=${existing.email} username=${existing.username}.`
      );
      console.log("  Sign in with the existing credentials, or drop the old row first.");
    }
  } else {
    const passwordHash = await bcrypt.hash(password, 12);
    await User.create({
      email: email.toLowerCase(),
      username,
      passwordHash,
      role: "admin",
    });
    console.log(`✔ Created admin user ${email} (username: ${username}).`);
    console.log("  → Sign in at http://localhost:3000/admin/login");
  }

  await mongoose.disconnect();
} main().catch((err) => {
  console.error("✘ create-admin failed:", err.message);
  process.exit(1);
});
