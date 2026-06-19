import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import federation from "@originjs/vite-plugin-federation";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "mf_recommendations",
      filename: "remoteEntry.js",
      exposes: {
        "./Recommendations": "./src/Recommendations.jsx",
      },
      shared: ["react", "react-dom", "react-router-dom", "@apollo/client", "graphql"],
    }),
  ],
  server: { port: 3005, strictPort: true, cors: true },
  preview: { port: 3005, strictPort: true, cors: true },
  build: { target: "esnext", modulePreload: false, cssCodeSplit: false },
});
