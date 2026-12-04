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
                if ("status" in data) {
                    status = data.status;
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
    <div class="form-fields">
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
    </div>

    <div>
        <p>
            Once you downloaded the zip, extract it to a place you can easily access. Make sure to keep all files
            together!
        </p>
        <p>
            Run the app by opening
            <strong>
                {#if platform === "osx"}
                    Discord Development.app
                {:else if platform === "win"}
                    DiscordDevelopment.exe
                {:else}
                    DiscordDevelopment
                {/if}
            </strong>
        </p>
    </div>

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

    p {
        line-height: 1.5;
        color: var(--muted);
    }
</style>
