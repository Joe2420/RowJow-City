import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The console talks to the Town API through this dev proxy, so the session
// cookie stays same-origin (SameSite=Strict) and nothing listens beyond localhost.
const api = process.env.ROWJOW_API ?? "http://127.0.0.1:4100";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: api },
      "/auth": { target: api },
    },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  test: { environment: "jsdom", include: ["test/**/*.test.{ts,tsx}"] },
});
