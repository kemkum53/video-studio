import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.STUDIO_WEB_PORT ?? 5180),
    strictPort: true,
    host: "127.0.0.1",
    fs: { allow: [".."] },
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.STUDIO_PORT ?? 8420}`, changeOrigin: false },
    },
  },
});
