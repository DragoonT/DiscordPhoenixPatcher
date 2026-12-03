import { createHash } from "node:crypto";
import { createWriteStream, existsSync, openAsBlob } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { createBrotliDecompress } from "node:zlib";

import { desktopFiles, desktopZip } from "../src/lib/desktop/archive.ts";
import {
    type architectures,
    downloadDesktop,
    isArchitecture,
    isPlatform,
    type platforms
} from "../src/lib/desktop/download.ts";
import { createProgressDisplay } from "./desktopProgress.ts";

const progress = createProgressDisplay();

function trackBytes(onProgress: (completed: number) => void, onChunk?: (chunk: Uint8Array) => void) {
    let completed = 0;
    onProgress(completed);

    return new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
            onChunk?.(chunk);
            completed += chunk.length;
            onProgress(completed);
            controller.enqueue(chunk);
        }
    });
}

async function extractDesktop(
    tar: Blob,
    platform: keyof typeof platforms,
    arch: keyof typeof architectures,
    directory: string
) {
    const total = tar.size;
    for await (const { name, file, permissions, start } of desktopFiles(tar, platform, arch, progress.update)) {
        const parts = name.split("/");
        if (process.platform === "win32" && parts.some(part => /[ .]$/.test(part))) {
            throw new Error(`Invalid Windows file path: ${name}`);
        }
        const destination = join(directory, ...parts);
        await mkdir(dirname(destination), { recursive: true });

        const status = `Extracting ${name}`;
        const stream = file.pipeThrough(
            trackBytes(bytesRead => progress.update({ status, completed: start + bytesRead, total }))
        );
        await pipeline(stream, createWriteStream(destination, { flags: "wx", mode: permissions }));
    }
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
        console.log(`Usage: pnpm patch-desktop [--platform linux|osx|win] [--architecture x64|arm64] [--output PATH]

Defaults to this computer's platform and architecture. Saves the patched app to a new directory.
Use --output FILE.zip to write a ZIP and replace any existing file at that path.`);
        return;
    }
    const hostPlatforms: Record<string, string> = { darwin: "osx", win32: "win", linux: "linux" };
    const platform = values.platform ?? hostPlatforms[process.platform];
    const arch = values.architecture;
    if (!isPlatform(platform) || !isArchitecture(arch)) {
        throw new Error("Choose --platform linux|osx|win and --architecture x64|arm64.");
    }

    progress.message(`Looking up the latest Phoenix desktop build for ${platform} ${arch}…`);
    const { body, sha256, filename, size } = await downloadDesktop(platform, arch);
    const output = values.output ?? basename(filename, ".zip");
    const destination = resolve(output);
    const zip = output.toLowerCase().endsWith(".zip");
    if (!zip && existsSync(destination)) {
        await body.cancel();
        throw new Error(`Output path already exists: ${output}. Choose a new directory with --output.`);
    }
    const directory = await mkdtemp(join(tmpdir(), "discord-phoenix-"));
    try {
        const tarPath = join(directory, "full.tar");
        const hash = createHash("sha256");
        const downloadStatus = "Downloading and unpacking the build";
        progress.message(downloadStatus);
        const checked = body.pipeThrough(
            trackBytes(
                completed => progress.update({ status: downloadStatus, completed, total: size }),
                chunk => hash.update(chunk)
            )
        );
        await pipeline(checked, createBrotliDecompress(), createWriteStream(tarPath));
        progress.message("Verifying the download SHA-256…");
        if (hash.digest("hex") !== sha256) {
            throw new Error("The downloaded package does not match Discord's SHA-256 digest.");
        }

        const tar = await openAsBlob(tarPath);
        const stagingDirectory = await mkdtemp(join(dirname(destination), ".discord-phoenix-"));
        try {
            if (zip) {
                progress.message("Patching and compressing the app…");
                const archive = await desktopZip(tar, platform, arch, { onProgress: progress.update });
                const writeStatus = "Writing the ZIP";
                progress.message(writeStatus);
                const staging = join(stagingDirectory, "output.zip");
                const stream = archive
                    .stream()
                    .pipeThrough(
                        trackBytes(completed =>
                            progress.update({ status: writeStatus, completed, total: archive.size })
                        )
                    );
                await pipeline(stream, createWriteStream(staging));
                await rename(staging, destination);
            } else {
                progress.message("Patching and extracting the app…");
                const staging = join(stagingDirectory, "app");
                await extractDesktop(tar, platform, arch, staging);
                await rename(staging, destination);
            }
        } finally {
            await rm(stagingDirectory, { recursive: true, force: true });
        }
        progress.update({ status: "Desktop patch complete", completed: 1, total: 1 });
        progress.finish();
        if (platform === "osx") {
            console.warn("Patching invalidates Discord's code signature. macOS may refuse to run the modified app.");
        }
        console.log(output);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

main().catch(error => {
    progress.clear();
    console.error(error.message);
    process.exitCode = 1;
});
