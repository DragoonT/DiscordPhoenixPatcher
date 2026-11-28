import { buildApk } from "./apk/build.ts";
import type { Progress } from "./progress.ts";
import { downloadSplits, latestAlpha, selectedSplits } from "./splits.ts";

export interface BuildRequest {
    architecture: string;
    density: string;
    language: string;
    packageName: string;
    key: JsonWebKey;
}

export type BuildMessage = Progress | { error: string } | { apk: Blob; filename: string };

function notify(message: BuildMessage) {
    self.postMessage(message);
}

self.onmessage = async ({ data }: MessageEvent<BuildRequest>) => {
    try {
        const { architecture, density, language, packageName, key } = data;
        const version = await latestAlpha();
        const files = await downloadSplits(
            selectedSplits(architecture, density, language),
            split => fetch(`/api/download?version=${version}&split=${split}`),
            notify
        );
        const apk = await buildApk(files, packageName, key, notify);
        notify({ apk, filename: `${packageName}-${version}-${architecture}.apk` });
    } catch (error) {
        notify({ error: error instanceof Error ? error.message : "Could not build the APK." });
    }
};
