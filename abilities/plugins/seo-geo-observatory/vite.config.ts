import tailwindcss from "@tailwindcss/vite";
import { vettaPluginFederation } from "@vetta-org/plugin-vite";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [
    tailwindcss(),
    vettaPluginFederation({
      name: "seo_geo_observatory",
      entry: "./src/index.tsx",
      hostUi: true,
      hostThemeUi: true,
    }),
  ],
  esbuild: { jsx: "automatic", jsxImportSource: "react" },
  test: { environment: "jsdom" },
});
