import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";

// Each microfrontend exposes its own `remoteEntry.js`. The shell pulls
// the entry from `http://localhost:3001/assets/remoteEntry.js`.
export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "mf_auth",
      filename: "remoteEntry.js",
      exposes: {
        "./AuthApp": "./src/AuthApp.jsx",
      },
      shared: ["react", "react-dom", "react-router-dom", "@apollo/client", "graphql"],
    }),
  ],
  server: { port: 3001, strictPort: true, cors: true },
  preview: { port: 3001, strictPort: true, cors: true },
  build: { target: "esnext", modulePreload: false, cssCodeSplit: false },
});
