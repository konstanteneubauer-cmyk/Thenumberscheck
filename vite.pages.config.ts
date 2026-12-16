import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import path from "node:path";
import { meterOcrAssets } from "./meter-ocr-assets";

// GitHub Pages is a separate, browser-only build. Lovable's TanStack Start
// configuration in vite.config.ts remains untouched.
const repositoryRoot = process.cwd();
// Keep the existing GitHub Pages URL working until the domain is activated.
// After the custom domain is configured in GitHub Pages, build with TNC_SITE_BASE=/.
const siteBase = process.env.TNC_SITE_BASE === "/" ? "/" : "/Thenumberscheck/";

export default defineConfig({
  root: path.join(repositoryRoot, "github-pages"),
  define: { "import.meta.env.VITE_TNC_STATIC": JSON.stringify("true") },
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
        } catch {
          /* Leave non-asset JSON unchanged. */
        }
      },
    },
    tanstackRouter({
      routesDirectory: path.join(repositoryRoot, "src/routes"),
      generatedRouteTree: path.join(repositoryRoot, "src/routeTree.gen.ts"),
    }),
    react(),
    tailwindcss(),
    tsconfigPaths({ root: repositoryRoot, projects: ["tsconfig.json"] }),
  ],
  build: {
    rollupOptions: { output: { assetFileNames: meterOcrAssets } },
    outDir: path.join(repositoryRoot, "dist-pages"),
    emptyOutDir: true,
    minify: false, // temporary diagnostic build: keeps call stacks readable
  },
});
