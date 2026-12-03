<script lang="ts">
    import { onDestroy } from "svelte";

    import type { DesktopRequest, DesktopMessage } from "../lib/desktop/build.worker.ts";
    import { architectures, platforms } from "../lib/desktop/download.ts";
    import { saveDownload } from "../lib/saveDownload.ts";

    let platform = $state<DesktopRequest["platform"]>("linux");
    let arch = $state<DesktopRequest["arch"]>("x64");
    let status = $state("");
    let error = $state("");
    let download = $state<{ url: string; filename: string }>();
    let worker: Worker | undefined;

    function finish() {
        worker?.terminate();
        worker = undefined;
        status = "";
    }

    function submit(event: SubmitEvent) {
        event.preventDefault();
        if (worker) {
            return;
        }
        if (download) {
            URL.revokeObjectURL(download.url);
            download = undefined;
        }
        error = "";
        status = "Downloading the desktop app…";
        try {
            worker = new Worker(new URL("../lib/desktop/build.worker.ts", import.meta.url), { type: "module" });
            worker.onmessage = ({ data }: MessageEvent<DesktopMessage>) => {
                if ("patching" in data) {
                    status = "Patching the desktop app…";
                    return;
                }
                if ("file" in data) {
                    status = `Packaging ${data.file}`;
                    return;
                }
                finish();
                if ("error" in data) {
                    error = data.error;
                    return;
                }
                download = saveDownload(data.zip, data.filename);
            };
            worker.onerror = event => {
                error = event.message || "The desktop download worker stopped.";
                finish();
            };
            worker.postMessage({ platform, arch } satisfies DesktopRequest);
        } catch (cause) {
            error = cause instanceof Error ? cause.message : "Could not start the desktop download.";
            finish();
        }
    }

    onDestroy(() => {
        worker?.terminate();
        if (download) {
            URL.revokeObjectURL(download.url);
        }
    });
</script>

<form onsubmit={submit}>
    <label>
        Operating system
        <select bind:value={platform} disabled={!!status}>
            {#each Object.entries(platforms) as [value, label]}
                <option {value}>{label}</option>
            {/each}
        </select>
    </label>
    <label>
        Architecture
        <select bind:value={arch} disabled={!!status}>
            {#each Object.entries(architectures) as [value, label]}
                <option {value}>{label}</option>
            {/each}
        </select>
    </label>
    <button type="submit" disabled={!!status}>Build patched desktop ZIP</button>
    {#if platform === "osx"}
        <small>Patching invalidates Discord's code signature. macOS may refuse to run the modified app.</small>
    {/if}
    {#if status}
        <small role="status">{status}</small>
    {/if}
    {#if error}
        <small role="alert">{error}</small>
    {/if}
    {#if download}
        <a href={download.url} download={download.filename}>Save {download.filename}</a>
    {/if}
</form>

<style>
    small {
        overflow-wrap: anywhere;
    }
</style>
