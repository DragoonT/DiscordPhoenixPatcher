import { text } from "../apk/binary.ts";
import { patchPhoenixHost } from "../apk/native.ts";
import { compressFile, type Entry, pack } from "../apk/zip.ts";
import type { Progress } from "../progress.ts";
import type { architectures, platforms } from "./download.ts";

const executable = {
    linux: "bin/discord-phoenix",
    osx: "Discord Phoenix.app/Contents/MacOS/Discord",
    win: "Discord.exe"
};

const hostAbi = {
    x64: "x86_64",
    arm64: "arm64-v8a"
};

async function patchExecutable(file: Blob, arch: keyof typeof architectures) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { offset, length } = patchPhoenixHost(bytes, hostAbi[arch]);
    const end = offset + length;
    return new Blob([file.slice(0, offset), bytes.subarray(offset, end), file.slice(end)]);
}

function stringField(bytes: Uint8Array) {
    const end = bytes.indexOf(0);
    return text.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

function octalField(bytes: Uint8Array) {
    const field = stringField(bytes).trim();
    if (!/^[0-7]+$/.test(field)) {
        throw new Error("Invalid number in the desktop tar header.");
    }
    return parseInt(field, 8);
}

export async function* desktopFiles(
    tar: Blob,
    platform: keyof typeof platforms,
    arch: keyof typeof architectures,
    onProgress?: (progress: Progress) => void
) {
    const names = new Set<string>();
    const total = tar.size;
    let longName: string | undefined;
    let offset = 0;
    while (true) {
        const header = new Uint8Array(await tar.slice(offset, offset + 512).arrayBuffer());
        if (header.length !== 512) {
            throw new Error("Incomplete desktop tar archive.");
        }
        if (header.every(byte => byte === 0)) {
            break;
        }
        const checksum = octalField(header.subarray(148, 156));
        header.fill(32, 148, 156);
        if (header.reduce((sum, byte) => sum + byte, 0) !== checksum) {
            throw new Error("Invalid desktop tar header checksum.");
        }

        const size = octalField(header.subarray(124, 136));
        const start = offset + 512;
        offset = start + Math.ceil(size / 512) * 512;
        if (offset > tar.size) {
            throw new Error("Incomplete file in desktop tar archive.");
        }
        let file = tar.slice(start, start + size);
        const type = header[156];
        if (type === 0x4c) {
            // Discord uses GNU long-name records for paths inside the macOS bundle.
            longName = stringField(new Uint8Array(await file.arrayBuffer()));
            continue;
        }
        const path = longName ?? stringField(header.subarray(0, 100));
        longName = undefined;
        if (path === "delta_manifest.json") {
            continue;
        }
        if ((type !== 0 && type !== 0x30) || !path.startsWith("files/")) {
            throw new Error(`Unexpected desktop tar entry: ${path}`);
        }
        const name = path.slice("files/".length);
        const parts = name.split("/");
        if (parts.some(part => !part || part === "." || part === "..") || /[\\:\0]/.test(name) || names.has(name)) {
            throw new Error(`Invalid or duplicate desktop file: ${name}`);
        }
        names.add(name);
        if (name === executable[platform]) {
            onProgress?.({ status: `Patching ${name}`, completed: start, total });
            file = await patchExecutable(file, arch);
        }
        const permissions = octalField(header.subarray(100, 108)) & 0o777;
        yield { name, file, permissions, start };
    }
    if (!names.has(executable[platform])) {
        throw new Error(`The archive is missing ${executable[platform]}.`);
    }
}

export async function desktopZip(
    tar: Blob,
    platform: keyof typeof platforms,
    arch: keyof typeof architectures,
    onProgress?: (progress: Progress) => void
) {
    const entries: Entry[] = [];
    const total = tar.size;
    for await (const { name, file, permissions, start } of desktopFiles(tar, platform, arch, onProgress)) {
        const status = `Compressing ${name}`;
        onProgress?.({ status, completed: start, total });
        entries.push(
            await compressFile(name, file, 0o100000 | permissions, bytesRead => {
                onProgress?.({ status, completed: start + bytesRead, total });
            })
        );
    }
    onProgress?.({ status: "Finalizing the ZIP…", completed: total, total });
    const { files, directory, end } = pack(entries);
    return new Blob([files, directory, end], { type: "application/zip" });
}
