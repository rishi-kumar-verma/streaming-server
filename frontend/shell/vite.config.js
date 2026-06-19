import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";

// The shell is the *host*. It consumes remotes that each microfrontend
// publishes from its own dev server. In production, point `remotes`
// at the deployed remote URL (e.g. https://streamly-mf-auth.vercel.app/assets/remoteEntry.js).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  // In production (Vercel), use env vars for remote URLs.
  // Locally, fall back to localhost dev servers.
  const remoteUrl = (name, localPort) =>
    env[`VITE_MF_${name.toUpperCase()}_URL`] || `http://localhost:${localPort}/assets/remoteEntry.js`;

  return {
    plugins: [
      react(),
      federation({
        name: "shell",
        remotes: {
          mf_auth: remoteUrl("auth", 3001),
          mf_video_player: remoteUrl("video_player", 3002),
          mf_video_upload: remoteUrl("video_upload", 3003),
          mf_comments: remoteUrl("comments", 3004),
          mf_recommendations: remoteUrl("recommendations", 3005),
        },
        shared: ["react", "react-dom", "react-router-dom", "@apollo/client", "graphql"],
      }),
    ],
    server: { port: 3000, strictPort: true },
    build: { target: "esnext", modulePreload: false, cssCodeSplit: false },
  };
});
