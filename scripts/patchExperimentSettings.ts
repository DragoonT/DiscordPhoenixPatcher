import { link, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { patchExperimentSettings } from "../src/desktop/experiments/settings.ts";
import { isAppImage, patchAppImage } from "./lib/appImage.ts";

async function main() {
    const [input, output, ...extra] = process.argv.slice(2);
    if (input === "--help" && !output) {
        console.log("Usage: node scripts/patchExperimentSettings.ts INPUT OUTPUT");
        console.log(
            "Accepts x64 and ARM64 Phoenix executables for Linux, Windows, and macOS, or a Linux AppImage. AppImages require squashfs-tools."
        );
        return;
    }
    if (!input || !output || extra.length) {
        throw new Error("Specify an input and a new output path. Use --help for details.");
    }

    const destination = resolve(output);
    const mode = (await stat(input)).mode & 0o777;
    const bytes = await readFile(input);
    const stagingDirectory = await mkdtemp(join(dirname(destination), ".phoenix-experiments-"));
    try {
        const staging = join(stagingDirectory, "discord-phoenix");
        if (isAppImage(bytes)) {
            await patchAppImage(bytes, staging, mode);
        } else {
            patchExperimentSettings(bytes);
            await writeFile(staging, bytes, { mode });
        }
        await link(staging, destination);
    } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
    }
    console.log(destination);
}

main().catch(error => {
    if (error.code === "ENOENT" && (error.path === "unsquashfs" || error.path === "mksquashfs")) {
        console.error("Patching an AppImage requires unsquashfs and mksquashfs from squashfs-tools.");
    } else {
        console.error(error.message);
    }
    process.exitCode = 1;
});
