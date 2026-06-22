import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Single SPA lives in client/. In dev, Vite is the front door (serves the UI
// and proxies /api -> the internal Express API). The Vite port honors the PORT
// env var (preview/launch tooling injects it), defaulting to 5173. The Express
// API stays on its own API_PORT (default 8787) so the two never collide.
// In prod, `npm run build` emits dist-client/, which Express serves statically.
const apiPort = Number(process.env.API_PORT) || 8787;
export default defineConfig({
  root: "client",
  plugins: [react()],
  server: {
    port: Number(process.env.PORT) || 5173,
    proxy: {
      "/api": {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "../dist-client",
    emptyOutDir: true,
  },
});
