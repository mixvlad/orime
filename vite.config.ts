import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createNotesApi } from "./server/api.mjs";

function notesApiPlugin(): Plugin {
  const api = createNotesApi();
  return {
    name: "notes-fs-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await api.handleRequest(req, res);
        if (!handled) next();
      });
    },
  };
}

const isDemoBuild = process.env.VITE_DEMO_MODE === "true";

export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: isDemoBuild ? [react()] : [react(), notesApiPlugin()],
  build: isDemoBuild ? { outDir: "dist-demo" } : undefined,
  server: {
    port: 4321,
    host: "127.0.0.1",
  },
});
