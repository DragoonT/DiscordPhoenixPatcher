import { createHash } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { createBrotliDecompress } from "node:zlib";

import { desktopZip } from "../src/lib/desktop/archive.ts";
import { downloadDesktop, isArchitecture, isPlatform } from "../src/lib/desktop/download.ts";
import type { Progress } from "../src/lib/progress.ts";

function byteProgress() {
    let lastUpdate = -Infinity;

    return ({ status, completed, total }: Progress) => {
        const now = performance.now();
        if (completed < total && now - lastUpdate < 1000) {
            return;
        }
        lastUpdate = now;
        const percentage = Math.floor((completed / total) * 100);
        const mib = 1024 * 1024;
        console.error(`[${percentage}%] ${status} (${(completed / mib).toFixed(1)}/${(total / mib).toFixed(1)} MiB)`);
    };
}

function trackTransfer(status: string, total: number, onChunk?: (chunk: Uint8Array) => void) {
    const report = byteProgress();
    let completed = 0;
    report({ status, completed, total });

    return new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
            onChunk?.(chunk);
            completed += chunk.length;
            report({ status, completed, total });
            controller.enqueue(chunk);
        }
    });
}

async function main() {
    const { values } = parseArgs({
        options: {
            platform: { type: "string" },
            architecture: { type: "string", default: process.arch },
            output: { type: "string" },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(`Usage: pnpm patch-desktop [--platform linux|osx|win] [--architecture x64|arm64] [--output FILE]

Defaults to this computer's platform and architecture. Downloads and patches the desktop app and saves it as a ZIP.`);
        return;
    }
    const hostPlatforms: Record<string, string> = { darwin: "osx", win32: "win", linux: "linux" };
    const platform = values.platform ?? hostPlatforms[process.platform];
    const arch = values.architecture;
    if (!isPlatform(platform) || !isArchitecture(arch)) {
        throw new Error("Choose --platform linux|osx|win and --architecture x64|arm64.");
    }

    console.error(`Looking up the latest Phoenix desktop build for ${platform} ${arch}…`);
    const { body, sha256, filename, size } = await downloadDesktop(platform, arch);
    const directory = await mkdtemp(join(tmpdir(), "discord-phoenix-"));
    try {
        const tarPath = join(directory, "full.tar");
        const hash = createHash("sha256");
        const checked = body.pipeThrough(
            trackTransfer("Downloading and unpacking the build", size, chunk => {
                hash.update(chunk);
            })
        );
        await pipeline(checked, createBrotliDecompress(), createWriteStream(tarPath));
        console.error("Verifying the download SHA-256…");
        if (hash.digest("hex") !== sha256) {
            throw new Error("The downloaded package does not match Discord's SHA-256 digest.");
        }

        console.error("Patching and packaging the desktop app…");
        const archive = await desktopZip(await openAsBlob(tarPath), platform, arch, byteProgress());
        const output = values.output ?? filename;
        const stagingDirectory = await mkdtemp(join(dirname(output), ".discord-phoenix-"));
        try {
            const staging = join(stagingDirectory, "output.zip");
            const stream = archive.stream().pipeThrough(trackTransfer("Writing the ZIP", archive.size));
            await pipeline(stream, createWriteStream(staging));
            await rename(staging, output);
        } finally {
            await rm(stagingDirectory, { recursive: true, force: true });
        }
        if (platform === "osx") {
            console.warn("Patching invalidates Discord's code signature. macOS may refuse to run the modified app.");
        }
        console.log(output);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
