import { desktopZip } from "./archive.ts";
import type { platforms, architectures } from "./download.ts";

export interface DesktopRequest {
    platform: keyof typeof platforms;
    arch: keyof typeof architectures;
}

export type DesktopMessage =
    | { patching: true }
    | { file: string }
    | { error: string }
    | { zip: Blob; filename: string };

self.onmessage = async ({ data }: MessageEvent<DesktopRequest>) => {
    try {
        const query = new URLSearchParams({ platform: data.platform, arch: data.arch });
        const response = await fetch(`/api/desktop?${query}`);
        if (!response.ok) {
            throw new Error((await response.text()) || `Desktop download failed (HTTP ${response.status}).`);
        }
        const filename = response.headers.get("X-Zip-Filename");
        if (!filename) {
            throw new Error("Missing desktop download filename.");
        }
        const tar = await response.blob();
        self.postMessage({ patching: true } satisfies DesktopMessage);
        const zip = await desktopZip(tar, data.platform, data.arch, file => {
            self.postMessage({ file } satisfies DesktopMessage);
        });
        self.postMessage({ zip, filename } satisfies DesktopMessage);
    } catch (error) {
        self.postMessage({
            error: error instanceof Error ? error.message : "Could not package the desktop app."
        } satisfies DesktopMessage);
    }
};
