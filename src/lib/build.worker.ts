import { buildApk } from "./apk/build.ts";
import { latestAlpha, selectedSplits } from "./splits.ts";

export interface BuildRequest {
    architecture: string;
    density: string;
    language: string;
    packageName: string;
    key: JsonWebKey;
}

export type BuildMessage = { status: string } | { error: string } | { apk: Blob; filename: string };

function notify(message: BuildMessage) {
    self.postMessage(message);
}

self.onmessage = async ({ data }: MessageEvent<BuildRequest>) => {
    try {
        const { architecture, density, language, packageName, key } = data;
        const version = await latestAlpha();
        const files = await Promise.all(
            selectedSplits(architecture, density, language).map(async split => {
                const response = await fetch(`/api/download?version=${version}&split=${split}`);
                if (!response.ok) {
                    throw new Error("Could not download " + split + ".apk");
                }
                return response.blob();
            })
        );
        const apk = await buildApk(files, packageName, key, status => notify({ status }));
        notify({ apk, filename: `${packageName}-${version}-${architecture}.apk` });
    } catch (error) {
        notify({ error: error instanceof Error ? error.message : "Could not build the APK." });
    }
};
