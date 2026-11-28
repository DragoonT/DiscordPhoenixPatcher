import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, glob, mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import mergerSource from "../../../scripts/MergeResources.java?raw";
import { patchLaunchPreference } from "./phoenix.js";

const exec = promisify(execFile);

async function buildTools() {
    if (process.env.ANDROID_BUILD_TOOLS) {
        return process.env.ANDROID_BUILD_TOOLS;
    }
    const root = join(process.env.ANDROID_HOME, "build-tools");
    const versions = (await readdir(root)).filter(name => /^\d+\.\d+\.\d+$/.test(name));
    versions.sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
    if (!versions.length) {
        throw new Error("Android SDK Build Tools are missing.");
    }
    return join(root, versions[0]);
}

async function bundletoolClasspath() {
    if (process.env.BUNDLETOOL_CLASSPATH) {
        return process.env.BUNDLETOOL_CLASSPATH;
    }
    const cache = join(process.env.GRADLE_USER_HOME ?? join(homedir(), ".gradle"), "caches/modules-2/files-2.1");
    const jars = [];
    for (const artifact of [
        "com.android.tools.build/bundletool/1.18.3",
        "com.android.tools.build/aapt2-proto/9.1.0-14792394",
        "com.google.protobuf/protobuf-java/3.25.5",
        "com.google.guava/guava/33.3.1-jre",
        "com.google.guava/failureaccess/1.0.2"
    ]) {
        const [, name, version] = artifact.split("/");
        const [jar] = await Array.fromAsync(glob(join(cache, artifact, "*", `${name}-${version}.jar`)));
        if (!jar) {
            throw new Error("Set BUNDLETOOL_CLASSPATH to the bundletool-all JAR.");
        }
        jars.push(jar);
    }
    return jars.join(delimiter);
}

async function signingKey() {
    const state = process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state");
    const directory = resolve(process.env.PHOENIX_SIGNING_DIR ?? join(state, "discord-phoenix/signing"));
    const keystore = join(directory, "phoenix.p12");
    const password = join(directory, "password");
    try {
        await access(keystore);
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }

        await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
        const staging = await mkdtemp(directory + "-");
        try {
            const secret = join(staging, "password");
            await writeFile(secret, randomBytes(32).toString("hex"), { mode: 0o600 });
            await exec("keytool", [
                "-genkeypair",
                "-alias",
                "phoenix",
                "-keyalg",
                "RSA",
                "-keysize",
                "3072",
                "-validity",
                "10000",
                "-dname",
                "CN=Discord Phoenix Patcher",
                "-storetype",
                "PKCS12",
                "-keystore",
                join(staging, "phoenix.p12"),
                "-storepass:file",
                secret
            ]);
            await rename(staging, directory);
        } catch (error) {
            if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") {
                throw error;
            }
        } finally {
            await rm(staging, { recursive: true, force: true });
        }
    }
    return { keystore, password };
}

export async function buildApk(work, architecture, signal) {
    const tools = await buildTools();
    const classpath = await bundletoolClasspath();
    const run = (command, args) => exec(command, args, { cwd: work, signal, maxBuffer: 8 * 1024 * 1024 });

    const { stdout } = await run("unzip", ["-Z1", "architecture.apk"]);
    const libs = stdout.trimEnd().split("\n");
    const abi = architecture.replace("arm64_v8a", "arm64-v8a").replace("armeabi_v7a", "armeabi-v7a");
    if (!libs.includes(`lib/${abi}/liblibdiscord_wasm_host.so`)) {
        throw new Error(`This alpha has no Phoenix host for ${abi}.`);
    }

    const decoded = join(work, "decoded");
    await run("apktool", ["d", "-r", "--no-assets", "--no-debug-info", "base.apk", "-o", decoded]);
    const dex = await patchLaunchPreference(decoded);
    await run("apktool", ["b", "--no-apk", decoded]);

    const aapt = join(tools, "aapt2");
    for (const part of ["base", "density", "language"]) {
        await run(aapt, ["convert", "--output-format", "proto", "-o", part + ".proto.apk", part + ".apk"]);
    }
    await writeFile(join(work, "MergeResources.java"), mergerSource);
    await run("java", [
        "-cp",
        classpath,
        "MergeResources.java",
        "base.proto.apk",
        join(decoded, "build/apk", dex),
        "density.proto.apk",
        "language.proto.apk"
    ]);
    await run(aapt, ["convert", "-o", "unsigned.apk", "base.proto.apk"]);
    await run("unzip", ["-q", "architecture.apk", "lib/*"]);
    await run("zip", ["-q", "-0", "-r", "unsigned.apk", "lib"]);
    await run(join(tools, "zipalign"), ["-P", "16", "4", "unsigned.apk", "aligned.apk"]);

    const { keystore, password } = await signingKey();
    const output = join(work, "phoenix.apk");
    const signer = join(tools, "apksigner");
    await run(signer, [
        "sign",
        "--ks",
        keystore,
        "--ks-pass",
        `file:${password}`,
        "--v4-signing-enabled",
        "false",
        "--out",
        output,
        "aligned.apk"
    ]);
    await run(signer, ["verify", output]);
    return output;
}
