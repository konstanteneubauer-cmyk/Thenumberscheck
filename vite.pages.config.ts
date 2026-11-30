import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import path from "node:path";

// GitHub Pages is a separate, browser-only build. Lovable's TanStack Start
// configuration in vite.config.ts remains untouched.
const repositoryRoot = process.cwd();
const siteBase = "/Thenumberscheck/";

export default defineConfig({
  root: path.join(repositoryRoot, "github-pages"),
  publicDir: path.join(repositoryRoot, "public"),
  base: siteBase,
  plugins: [
    {
      name: "tnc-pages-local-assets",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith(".asset.json")) return;
        try {
          const asset = JSON.parse(code);
          if (typeof asset.url === "string" && asset.url.startsWith("/__l5e/")) {
            asset.url = siteBase.replace(/\/$/, "") + asset.url;
            return { code: JSON.stringify(asset), map: null };
          }
        } catch { /* Leave non-asset JSON unchanged. */ }
      },
    },
    tanstackRouter({ routesDirectory: path.join(repositoryRoot, "src/routes"), generatedRouteTree: path.join(repositoryRoot, "src/routeTree.gen.ts") }),
    react(),
    tailwindcss(),
    tsconfigPaths({ root: repositoryRoot, projects: ["tsconfig.json"] }),
  ],
  build: {
    outDir: path.join(repositoryRoot, "dist-pages"),
    emptyOutDir: true,
    minify: false, // temporary diagnostic build: keeps call stacks readable
  },
});
