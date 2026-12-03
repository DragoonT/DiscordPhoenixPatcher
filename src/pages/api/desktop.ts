import type { APIRoute } from "astro";

import { downloadDesktop, isArchitecture, isPlatform } from "../../lib/desktop/download.ts";

export const prerender = false;

export const GET: APIRoute = async ({ url, request }) => {
    const platform = url.searchParams.get("platform") ?? "";
    const arch = url.searchParams.get("arch") ?? "";
    if (!isPlatform(platform) || !isArchitecture(arch)) {
        return new Response("Unsupported desktop platform or architecture.", { status: 400 });
    }
    try {
        const { body, filename } = await downloadDesktop(platform, arch, request.signal);
        // The distro is already Brotli-encoded. Let the browser decode the tar during download.
        return new Response(body, {
            encodeBody: "manual",
            headers: {
                "Cache-Control": "no-store",
                "Content-Type": "application/x-tar",
                "Content-Encoding": "br",
                "X-Zip-Filename": filename
            }
        });
    } catch (error) {
        return new Response(error instanceof Error ? error.message : "Desktop download failed.", { status: 502 });
    }
};
