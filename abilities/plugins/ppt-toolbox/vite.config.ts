import { vettaPluginFederation } from "@vetta-org/plugin-vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		vettaPluginFederation({
			name: "ppt_toolbox",
			entry: "./src/index.tsx",
		}),
	],
});
