import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Read VITE_* variables from the repo-root .env (one env file for the whole monorepo).
  envDir: "../../",
  server: {
    port: 5173,
    host: true,
    // Allows opening the dev server through the local ngrok tunnel.
    allowedHosts: true,
    // Same-origin proxy so one public tunnel exposes both the Mini App and the API.
    proxy: {
      "/api": { target: "http://localhost:4000", changeOrigin: true },
      "/socket.io": { target: "http://localhost:4000", changeOrigin: true, ws: true },
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
