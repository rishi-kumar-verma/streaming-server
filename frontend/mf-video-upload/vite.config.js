import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "mf_video_upload",
      filename: "remoteEntry.js",
      exposes: {
        "./UploadApp": "./src/UploadApp.jsx",
      },
      shared: ["react", "react-dom", "react-router-dom"],
    }),
  ],
  server: { port: 3003, strictPort: true, cors: true },
  preview: { port: 3003, strictPort: true, cors: true },
  build: { target: "esnext", modulePreload: false, cssCodeSplit: false },
});
