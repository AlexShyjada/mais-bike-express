import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare()],
  environments: {
    client: {
      build: {
        rollupOptions: {
          // Dois apps: o site público (HTML estático, bom para SEO) e o sistema (SPA React em /painel)
          input: { site: "index.html", painel: "painel.html" },
        },
      },
    },
  },
});
