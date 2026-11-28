import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import { defineConfig } from "astro/config";

export default defineConfig({
    adapter: cloudflare({ imageService: "passthrough" }),
    session: false,
    integrations: [svelte()],

    server: {
        allowedHosts: import.meta.env.DEV || undefined
    }
});
