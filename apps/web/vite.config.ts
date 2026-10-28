import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = `http://127.0.0.1:${process.env.PORT}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.PORT_WEB) || undefined,
    strictPort: true,
    host: "127.0.0.1",
    proxy: {
      "/api": { target: server, changeOrigin: false },
      "/browser": { target: server, ws: true },
      "/ws": { target: server, ws: true },
      "/vnc": { target: server, ws: true },
    },
  },
});
