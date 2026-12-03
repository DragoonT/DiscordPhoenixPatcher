import { createHash } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { createBrotliDecompress } from "node:zlib";

import { desktopZip } from "../src/lib/desktop/archive.ts";
import { downloadDesktop, isArchitecture, isPlatform } from "../src/lib/desktop/download.ts";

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

    console.error("Downloading the latest Phoenix desktop build…");
    const { body, sha256, filename } = await downloadDesktop(platform, arch);
    const directory = await mkdtemp(join(tmpdir(), "discord-phoenix-"));
    try {
        const tarPath = join(directory, "full.tar");
        const hash = createHash("sha256");
        const checked = body.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, controller) {
                    hash.update(chunk);
                    controller.enqueue(chunk);
                }
            })
        );
        await pipeline(checked, createBrotliDecompress(), createWriteStream(tarPath));
        if (hash.digest("hex") !== sha256) {
            throw new Error("The downloaded package does not match Discord's SHA-256 digest.");
        }

        console.error("Patching and packaging the desktop app…");
        const archive = await desktopZip(await openAsBlob(tarPath), platform, arch);
        const output = values.output ?? filename;
        const destination = await open(output, "wx");
        try {
            await pipeline(archive.stream(), destination.createWriteStream());
        } catch (error) {
            await destination.close();
            await rm(output, { force: true });
            throw error;
        } finally {
            await destination.close();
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
