import { buildApk } from "./apk/build.ts";
import type { Progress } from "./progress.ts";
import { latestAlpha, selectedSplits } from "./splits.ts";

export interface BuildRequest {
    architecture: string;
    density: string;
    language: string;
    packageName: string;
    key: JsonWebKey;
}

export interface SplitProgress {
    split: string;
    loaded: number;
    total?: number;
    done: boolean;
}

export type BuildMessage =
    | Progress
    | { downloads: SplitProgress[] }
    | { download: SplitProgress }
    | { error: string }
    | { apk: Blob; filename: string };

function notify(message: BuildMessage) {
    self.postMessage(message);
}

function downloadApk(version: number, split: string): Promise<Blob> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", `/api/download?version=${version}&split=${split}`);
        xhr.responseType = "blob";
        xhr.onprogress = event => {
            const total = event.lengthComputable
                ? event.total
                : Number(xhr.getResponseHeader("X-APK-Size")) || undefined;
            notify({ download: { split, loaded: event.loaded, total, done: false } });
        };
        xhr.onload = () => {
            if (xhr.status !== 200) {
                reject(new Error(`Could not download ${split}.apk (HTTP ${xhr.status}).`));
                return;
            }
            const file: Blob = xhr.response;
            notify({ download: { split, loaded: file.size, total: file.size, done: true } });
            resolve(file);
        };
        xhr.onerror = () => reject(new Error(`Could not download ${split}.apk.`));
        xhr.send();
    });
}

self.onmessage = async ({ data }: MessageEvent<BuildRequest>) => {
    try {
        const { architecture, density, language, packageName, key } = data;
        const version = await latestAlpha();
        const splits = selectedSplits(architecture, density, language);
        notify({ downloads: splits.map(split => ({ split, loaded: 0, done: false })) });
        const files = await Promise.all(splits.map(split => downloadApk(version, split)));
        const apk = await buildApk(files, packageName, key, notify);
        notify({ apk, filename: `${packageName}-${version}-${architecture}.apk` });
    } catch (error) {
        notify({ error: error instanceof Error ? error.message : "Could not build the APK." });
    }
};
