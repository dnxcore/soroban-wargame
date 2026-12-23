import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const port = Number(process.env.PORT ?? 4300);

export default defineConfig({
  root: path("./"),
  // `npm start` builds and then previews: it serves the built files and nothing else.
  preview: { port, strictPort: true },
  // `npm run dev` serves source files, so say exactly which. The repository can
  // hold secrets (.keys/, .env) that must never be readable over HTTP.
  server: {
    port,
    strictPort: true,
    fs: {
      strict: true,
      allow: [
        path("./"),
        path("../client"),
        path("../contracts/levels"),
        path("../deployments"),
        path("../node_modules"),
      ],
      deny: [".env", ".env.*", "*.{crt,pem}", "*.secret", "**/.git/**", "**/.keys/**"],
    },
  },
  build: { chunkSizeWarningLimit: 2000 },
});
