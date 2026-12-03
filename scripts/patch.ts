import { randomUUID } from "node:crypto";
import { openAsBlob, statSync } from "node:fs";
import { link, mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";

import { buildApk } from "../src/lib/apk/build.ts";
import { defaultPackage, validatePackage } from "../src/lib/apk/manifest.ts";
import { generateKey } from "../src/lib/apk/sign.ts";
import { downloadSplit } from "../src/lib/download.ts";
import type { Progress } from "../src/lib/progress.ts";
import { downloadSplits, latestAlpha, selectedSplits } from "../src/lib/splits.ts";

async function signingKey(path: string): Promise<JsonWebKey> {
    try {
        return JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
        }
    }
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const staging = path + "." + randomUUID();
    try {
        await writeFile(staging, JSON.stringify(await generateKey()), { flag: "wx", mode: 0o600 });
        try {
            await link(staging, path);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
        }
    } finally {
        await rm(staging, { force: true });
    }
    return JSON.parse(await readFile(path, "utf8"));
}

function defaultKeyPath(): string {
    const state = process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state");
    const keyFile = "cli-signing-key.json";
    for (const legacyDirectory of ["discord-phoenix", "phoenix-android-patcher"]) {
        const legacyPath = join(state, legacyDirectory, keyFile);
        if (statSync(legacyPath, { throwIfNoEntry: false })) {
            return legacyPath;
        }
    }
    return join(state, "discord-phoenix-patcher", keyFile);
}

function showProgress({ status, completed, total }: Progress) {
    const filled = Math.floor((completed / total) * 20);
    const bar = "#".repeat(filled) + "-".repeat(20 - filled);
    const line = `[${bar}] ${completed}/${total} ${status}`;
    if (process.stderr.isTTY) {
        process.stderr.write("\r\x1b[K" + line);
    } else {
        console.error(line);
    }
}

async function main() {
    const { values } = parseArgs({
        options: {
            architecture: { type: "string", default: "arm64_v8a" },
            density: { type: "string", default: "xxhdpi" },
            language: { type: "string", default: "en" },
            package: { type: "string", default: defaultPackage },
            input: { type: "string" },
            output: { type: "string" },
            key: { type: "string" },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(`Usage: node scripts/patch.ts [options]

--architecture arm64_v8a|armeabi_v7a|x86_64|x86
--density hdpi|xxhdpi
--language en|de
--package ID       Android application ID (default: ${defaultPackage})
--input DIRECTORY  Read base.apk and the selected config.*.apk files locally
--output FILE      Destination APK (defaults to the package name plus .apk)
--key FILE         Local signing key (created on first use)`);
        return;
    }
    validatePackage(values.package);
    const splits = selectedSplits(values.architecture, values.density, values.language);
    let files: Blob[];
    if (values.input) {
        const directory = values.input;
        files = await Promise.all(splits.map(split => openAsBlob(join(directory, split + ".apk"))));
    } else {
        const version = await latestAlpha();
        files = await downloadSplits(splits, split => downloadSplit(version, split), showProgress);
    }
    const key = await signingKey(values.key ?? defaultKeyPath());
    const apk = await buildApk(files, values.package, key, showProgress);
    if (process.stderr.isTTY) {
        process.stderr.write("\n");
    }
    const output = values.output ?? values.package + ".apk";
    const file = await open(output, "wx");
    try {
        await pipeline(apk.stream(), file.createWriteStream());
    } catch (error) {
        await rm(output, { force: true });
        throw error;
    } finally {
        await file.close();
    }
    console.log(output);
}

main().catch(error => {
    if (process.stderr.isTTY) {
        process.stderr.write("\n");
    }
    console.error(error.message);
    process.exitCode = 1;
});
