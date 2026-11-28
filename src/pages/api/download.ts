import type { APIRoute } from "astro";

import { architectures, densities, languages, tracker } from "../../lib/splits.ts";

export const prerender = false;

const splits = new Set([
    "base",
    ...[architectures, densities, languages].flatMap(group => Object.keys(group).map(key => "config." + key))
]);

export const GET: APIRoute = async ({ url, request }) => {
    const version = url.searchParams.get("version");
    const split = url.searchParams.get("split");
    if (!version || !/^\d{1,10}$/.test(version) || !split || !splits.has(split)) {
        return new Response("Invalid version or split.", { status: 400 });
    }
    try {
        const response = await fetch(`${tracker}/download/${version}/${split}`, { signal: request.signal });
        if (!response.ok) {
            return new Response("APK split unavailable.", { status: response.status });
        }
        return new Response(response.body, { headers: { "Content-Type": "application/vnd.android.package-archive" } });
    } catch {
        return new Response("Could not reach the APK tracker.", { status: 502 });
    }
};
