import React from "react";
import ReactDOM from "react-dom/client";
import VideoPlayer from "./VideoPlayer";

// Standalone demo: paste a master playlist URL to test the player.
ReactDOM.createRoot(document.getElementById("root")).render(
  <div style={{ maxWidth: 960, margin: "40px auto", padding: 20 }}>
    <VideoPlayer
      src="https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
      poster=""
    />
  </div>
);
