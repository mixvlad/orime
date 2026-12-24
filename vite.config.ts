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

export default defineConfig({
  plugins: [react(), notesApiPlugin()],
  server: {
    port: 4321,
    host: "127.0.0.1",
  },
});
