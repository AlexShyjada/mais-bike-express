import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { readFileSync } from "node:fs";

/** <!--include:nome--> nos HTML do site puxa src/site/partials/nome.html (cabeçalho, rodapé, ícones). */
function siteIncludes(): Plugin {
  const load = (html: string, depth = 0): string =>
    depth > 3 ? html : html.replace(/<!--include:([\w-]+)-->/g, (_, n: string) => load(readFileSync(new URL(`./src/site/partials/${n}.html`, import.meta.url), "utf8"), depth + 1));
  return { name: "site-includes", transformIndexHtml: { order: "pre", handler: (html) => load(html) } };
}

export default defineConfig({
  plugins: [siteIncludes(), react(), cloudflare()],
  environments: {
    client: {
      build: {
        rollupOptions: {
          // Site público (home + casca das páginas de serviço, que o Worker preenche), formulário de pedido (/pedido), página do cliente (/acompanhar: orçamento e etapa) e sistema (/painel)
          input: { site: "index.html", pagina: "pagina.html", pedido: "pedido.html", acompanhar: "acompanhar.html", painel: "painel.html" },
        },
      },
    },
  },
});
