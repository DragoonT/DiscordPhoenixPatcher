import node from "@astrojs/node";
import svelte from "@astrojs/svelte";
import { defineConfig } from "astro/config";

export default defineConfig({
    adapter: node({ mode: "standalone" }),
    integrations: [svelte()]
});
