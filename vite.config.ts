import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  root: "web",
  // read VITE_ settings (social links) from the project .env; only VITE_ keys reach the browser
  envDir: path.resolve("."),
  plugins: [react()],
  define: { global: "globalThis" },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:8787", changeOrigin: true },
      "/actions.json": { target: "http://localhost:8787", changeOrigin: true },
    },
  },
  build: { outDir: "../dist", emptyOutDir: true, chunkSizeWarningLimit: 2500 },
});
