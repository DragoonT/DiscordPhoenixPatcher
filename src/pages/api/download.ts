import type { APIRoute } from "astro";

import { architectures, densities, languages, tracker } from "../../lib/splits.ts";

export const prerender = false;

const splits = new Set([
    "base",
    ...[architectures, densities, languages].flatMap(group => Object.keys(group).map(key => "config." + key))
]);

export const GET: APIRoute = async ({ url, request, locals }) => {
    const version = url.searchParams.get("version");
    const split = url.searchParams.get("split");
    if (!version || !/^\d{1,10}$/.test(version) || !split || !splits.has(split)) {
        return new Response("Invalid version or split.", { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const cacheKey = new URL(url.pathname, url.origin);
    cacheKey.search = new URLSearchParams({ version, split }).toString();

    const cache = await caches.open("apk-splits");
    const cached = await cache.match(cacheKey);
    if (cached) {
        return cached;
    }

    try {
        const response = await fetch(`${tracker}/download/${version}/${split}`, { signal: request.signal });
        if (response.status !== 200) {
            return new Response("APK split unavailable.", {
                status: response.ok ? 502 : response.status,
                headers: { "Cache-Control": "no-store" }
            });
        }
        const download = new Response(response.body, {
            headers: {
                "Content-Type": "application/vnd.android.package-archive",
                "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable"
            }
        });
        const size = response.headers.get("Content-Length");
        if (size && !response.headers.has("Content-Encoding")) {
            download.headers.set("X-APK-Size", size);
        }
        locals.cfContext.waitUntil(cache.put(cacheKey, download.clone()));
        return download;
    } catch {
        return new Response("Could not reach the APK tracker.", {
            status: 502,
            headers: { "Cache-Control": "no-store" }
        });
    }
};
