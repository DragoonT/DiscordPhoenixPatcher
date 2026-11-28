import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function patchLaunchPreference(decoded) {
    const matches = [];
    const pattern = "smali*/com/discord/phoenix_launch/PhoenixLaunch.smali";
    for await (const relative of glob(pattern, { cwd: decoded })) {
        const file = join(decoded, relative);
        const source = await readFile(file, "utf8");
        const [directory] = relative.split("/");
        for (const [method] of source.matchAll(/^\.method .*?^\.end method/gms)) {
            if (!method.includes('"launch_client"') || !method.includes('"unhealthy_phoenix_launches"')) {
                continue;
            }

            const preferenceRead =
                /Landroid\/content\/SharedPreferences;->getString\([^)]*\)Ljava\/lang\/String;\s+move-result-object (v\d+)/g;
            const reads = [...method.matchAll(preferenceRead)];
            if (reads.length !== 1 || !method.includes('"phoenix"')) {
                throw new Error("Unrecognized Phoenix launch preference.");
            }

            const [read, register] = reads[0];
            const patched = method.replace(
                read,
                [
                    read,
                    `    if-nez ${register}, :phoenix_preference_loaded`,
                    `    const-string ${register}, "phoenix"`,
                    "    :phoenix_preference_loaded"
                ].join("\n")
            );
            matches.push({ file, directory, source: source.replace(method, () => patched) });
        }
    }

    if (matches.length !== 1) {
        throw new Error("Expected exactly one Phoenix launch preference.");
    }

    const [match] = matches;
    await writeFile(match.file, match.source);
    return match.directory === "smali" ? "classes.dex" : match.directory.slice("smali_".length) + ".dex";
}
