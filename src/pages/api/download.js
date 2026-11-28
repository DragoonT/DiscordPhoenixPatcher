import { createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { buildApk } from "../../lib/server/build-apk.js";
import { architectures, densities, languages } from "../../lib/splits.js";

export const prerender = false;

const tracker = "https://tracker.vendetta.rocks/tracker";
let building = false;

export async function GET({ url, request }) {
    const architecture = url.searchParams.get("architecture");
    const density = url.searchParams.get("density");
    const language = url.searchParams.get("language");

    if (
        !Object.hasOwn(architectures, architecture) ||
        !Object.hasOwn(densities, density) ||
        !Object.hasOwn(languages, language)
    ) {
        return new Response("Choose a valid architecture, screen density and language.", { status: 400 });
    }
    if (building) {
        return new Response("Another APK is being built. Please retry shortly.", {
            status: 503,
            headers: { "Retry-After": "30" }
        });
    }

    building = true;
    let work;
    try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10 * 60 * 1000)]);
        work = await mkdtemp(join(tmpdir(), "discord-phoenix-"));
        const index = await fetch(`${tracker}/index`, { signal });
        if (!index.ok) {
            throw new Error("Could not look up the latest Discord alpha.");
        }
        const { latest } = await index.json();
        if (!Number.isSafeInteger(latest?.alpha)) {
            throw new Error("The tracker returned an invalid alpha version.");
        }

        const parts = {
            base: "base",
            architecture: `config.${architecture}`,
            density: `config.${density}`,
            language: `config.${language}`
        };
        for (const [name, split] of Object.entries(parts)) {
            const response = await fetch(`${tracker}/download/${latest.alpha}/${split}`, { signal });
            if (!response.ok || !response.body) {
                throw new Error(`Could not download ${split} for alpha ${latest.alpha}.`);
            }
            await pipeline(response.body, createWriteStream(join(work, name + ".apk")), { signal });
        }
        const apk = await buildApk(work, architecture, signal);
        const { size } = await stat(apk);
        // The download keeps its file descriptor after the temporary directory is removed.
        const file = await open(apk);
        return new Response(Readable.toWeb(file.createReadStream()), {
            headers: {
                "Content-Type": "application/vnd.android.package-archive",
                "Content-Disposition": `attachment; filename="discord-phoenix-${latest.alpha}-${architecture}-${density}-${language}.apk"`,
                "Content-Length": String(size),
                "Cache-Control": "no-store"
            }
        });
    } catch (error) {
        console.error(error);
        return new Response("Could not build the Phoenix APK for this alpha and device configuration.", {
            status: 502
        });
    } finally {
        building = false;
        if (work) {
            await rm(work, { recursive: true, force: true });
        }
    }
}
