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
import { latestAlpha, selectedSplits, tracker } from "../src/lib/splits.ts";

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
    const legacyPath = join(state, "discord-phoenix/cli-signing-key.json");
    if (statSync(legacyPath, { throwIfNoEntry: false })) {
        return legacyPath;
    }
    return join(state, "phoenix-android-patcher/cli-signing-key.json");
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
    const version = values.input ? undefined : await latestAlpha();
    const files = await Promise.all(
        splits.map(async split => {
            if (values.input) {
                return openAsBlob(join(values.input, split + ".apk"));
            }
            const response = await fetch(`${tracker}/download/${version}/${split}`);
            if (!response.ok) {
                throw new Error("Could not download " + split + ".apk");
            }
            return response.blob();
        })
    );
    const key = await signingKey(values.key ?? defaultKeyPath());
    const apk = await buildApk(files, values.package, key, console.log);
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
    console.error(error.message);
    process.exitCode = 1;
});
