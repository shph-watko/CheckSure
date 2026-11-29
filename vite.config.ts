import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  // Cloudflare Workers is hosted at the origin root; GitHub Pages is hosted
  // under /CheckSure/. Keep these build targets independent.
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react(), cloudflare({ viteEnvironment: { name: "worker" } })],
  environments: {
    worker: { build: { sourcemap: true } },
  },
});