import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = `http://127.0.0.1:${process.env.PORT}`;

export default defineConfig(({ mode }) => ({
  build:
    mode === "device-sign-in"
      ? {
          assetsDir: "device-assets",
          emptyOutDir: false,
          rolldownOptions: { input: fileURLToPath(new URL("./device-sign-in.html", import.meta.url)) },
        }
      : undefined,
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.PORT_WEB) || undefined,
    strictPort: true,
    host: "127.0.0.1",
    proxy: {
      "/api": { target: server, changeOrigin: false, ws: true },
      "/webhooks": { target: server, changeOrigin: false },
      "/browser": { target: server, ws: true },
      "/ws": { target: server, ws: true },
      "/vnc": { target: server, ws: true },
    },
  },
}));
