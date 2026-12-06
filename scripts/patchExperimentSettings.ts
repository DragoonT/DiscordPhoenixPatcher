import { execFile } from "node:child_process";
import { link, mkdtemp, open, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { patchExperimentSettings } from "../src/desktop/experiments/settings.ts";
import { readElf } from "../src/native/elf.ts";

const run = promisify(execFile);
const squashfsCompressors = new Map([
    [1, "gzip"],
    [3, "lzo"],
    [4, "xz"],
    [5, "lz4"],
    [6, "zstd"]
]);
const squashfsSuperblockSize = 96;

async function patchAppImage(bytes: Buffer<ArrayBuffer>, output: string, mode: number) {
    const elf = readElf(bytes);
    if (bytes[10] !== 2 || !elf.is64Bit || (elf.machine !== 0x3e && elf.machine !== 0xb7)) {
        throw new Error("Expected an x64 or ARM64 Linux Type 2 AppImage.");
    }

    const payload = elf.sectionTableEnd;
    if (
        payload > bytes.length - squashfsSuperblockSize ||
        bytes.toString("ascii", payload, payload + 4) !== "hsqs" ||
        bytes.readUInt16LE(payload + 28) !== 4
    ) {
        throw new Error("Could not find the AppImage's SquashFS payload.");
    }
    const compressor = squashfsCompressors.get(bytes.readUInt16LE(payload + 20));
    if (!compressor) {
        throw new Error("Unsupported AppImage SquashFS compression.");
    }

    const directory = dirname(output);
    const offset = String(payload);
    const snapshot = join(directory, "input.AppImage");
    const app = join(directory, "app");
    await writeFile(snapshot, bytes);
    await run("unsquashfs", ["-offset", offset, "-processors", "4", "-no-progress", "-d", app, snapshot]);

    const host = join(await realpath(app), "usr", "bin", "discord-phoenix");
    if ((await realpath(host)) !== host || !(await stat(host)).isFile()) {
        throw new Error("Expected a regular usr/bin/discord-phoenix inside the AppImage.");
    }
    const executable = await readFile(host);
    patchExperimentSettings(executable);
    await writeFile(host, executable);

    await run("mksquashfs", [
        app,
        output,
        "-offset",
        offset,
        "-comp",
        compressor,
        "-b",
        String(bytes.readUInt32LE(payload + 12)),
        "-noappend",
        "-all-root",
        "-processors",
        "4",
        "-no-progress"
    ]);

    // mksquashfs reserves the space before the payload. Restore the original ELF runtime there.
    const image = await open(output, "r+");
    try {
        await image.writeFile(bytes.subarray(0, payload));
        await image.chmod(mode);
    } finally {
        await image.close();
    }
}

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
        if (bytes.toString("ascii", 0, 4) === "\x7fELF" && bytes[8] === 0x41 && bytes[9] === 0x49) {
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
