import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare()],
  environments: {
    client: {
      build: {
        rollupOptions: {
          // Site público (HTML estático, bom para SEO), formulário de pedido (/pedido) e sistema (SPA React em /painel)
          input: { site: "index.html", pedido: "pedido.html", painel: "painel.html" },
        },
      },
    },
  },
});
