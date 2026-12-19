import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { staticDelivery } from "./vite/staticDelivery.ts";

const serverPort = process.env.KINGLET_PORT ?? "4870";

export default defineConfig({
  plugins: [react(), tailwindcss(), staticDelivery()],
  server: {
    port: Number(process.env.KINGLET_WEB_PORT ?? 5173),
    strictPort: true,
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        "**/.kinglet-dev/**",
      ],
    },
    proxy: {
      "/ws": { target: `ws://127.0.0.1:${serverPort}`, ws: true },
      "/api": { target: `http://127.0.0.1:${serverPort}` },
      "/oauth": { target: `http://127.0.0.1:${serverPort}` },
    },
  },
  build: { target: "es2024", chunkSizeWarningLimit: 800 },
});
