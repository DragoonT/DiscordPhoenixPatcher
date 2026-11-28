<script lang="ts">
    import { onDestroy, onMount } from "svelte";

    import { defaultPackage, validatePackage } from "../lib/apk/manifest.ts";
    import { generateKey } from "../lib/apk/sign.ts";
    import { detectAndroidArchitecture } from "../lib/architecture.ts";
    import type { BuildMessage, BuildRequest, SplitProgress } from "../lib/build.worker.ts";
    import type { Progress } from "../lib/progress.ts";
    import { architectures, densities, languages } from "../lib/splits.ts";

    let architecture = $state("arm64_v8a");
    let architectureEdited = false;
    let density = $state("xxhdpi");
    let language = $state("en");
    let packageName = $state(defaultPackage);
    let downloads = $state<SplitProgress[]>([]);
    let progress = $state<Progress>();
    let error = $state("");
    let busy = $state(false);
    let download = $state<{ url: string; filename: string }>();
    let worker: Worker | undefined;

    async function localKey(): Promise<JsonWebKey> {
        const storageKey = "phoenix-android-patcher-signing-key";
        return navigator.locks.request(storageKey, async () => {
            const saved = localStorage.getItem(storageKey) ?? localStorage.getItem("phoenix-signing-key");
            if (saved) {
                return JSON.parse(saved);
            }
            const key = await generateKey();
            localStorage.setItem(storageKey, JSON.stringify(key));
            return key;
        });
    }

    function finish() {
        worker?.terminate();
        worker = undefined;
        busy = false;
        downloads = [];
        progress = undefined;
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        if (busy) {
            return;
        }
        busy = true;
        error = "";
        if (download) {
            URL.revokeObjectURL(download.url);
            download = undefined;
        }
        try {
            validatePackage(packageName);
            const key = await localKey();
            worker = new Worker(new URL("../lib/build.worker.ts", import.meta.url), { type: "module" });
            worker.onmessage = ({ data }: MessageEvent<BuildMessage>) => {
                if ("downloads" in data) {
                    downloads = data.downloads;
                    return;
                }
                if ("download" in data) {
                    downloads = downloads.map(file => (file.split === data.download.split ? data.download : file));
                    return;
                }
                if ("status" in data) {
                    downloads = [];
                    progress = data;
                    return;
                }
                if ("error" in data) {
                    error = data.error;
                } else {
                    download = { url: URL.createObjectURL(data.apk), filename: data.filename };
                    const link = document.createElement("a");
                    link.href = download.url;
                    link.download = download.filename;
                    link.click();
                }
                finish();
            };
            worker.onerror = event => {
                error = event.message || "The build worker stopped.";
                finish();
            };
            worker.postMessage({ architecture, density, language, packageName, key } satisfies BuildRequest);
        } catch (cause) {
            error = cause instanceof Error ? cause.message : "Could not start the build.";
            finish();
        }
    }

    function formatSize(bytes: number) {
        if (bytes < 1024 * 1024) {
            return `${Math.round(bytes / 1024)} KiB`;
        }
        return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
    }

    onDestroy(() => {
        worker?.terminate();
        if (download) {
            URL.revokeObjectURL(download.url);
        }
    });

    onMount(async () => {
        for (const locale of navigator.languages) {
            const code = locale.split("-")[0].toLowerCase();
            if (Object.hasOwn(languages, code)) {
                language = code;
                break;
            }
        }

        density = window.devicePixelRatio * 160 < 360 ? "hdpi" : "xxhdpi";

        const detected = await detectAndroidArchitecture(navigator);
        if (detected && !architectureEdited && !busy) {
            architecture = detected;
        }
    });
</script>

<form onsubmit={submit}>
    <label>
        Architecture
        <select name="architecture" bind:value={architecture} onchange={() => (architectureEdited = true)}>
            {#each Object.entries(architectures) as [value, label]}
                <option {value}>{label}</option>
            {/each}
        </select>
    </label>
    <label>
        Screen density
        <select name="density" bind:value={density}>
            {#each Object.entries(densities) as [value, label]}
                <option {value}>{label}</option>
            {/each}
        </select>
    </label>
    <label>
        Language
        <select name="language" bind:value={language}>
            {#each Object.entries(languages) as [value, label]}
                <option {value}>{label}</option>
            {/each}
        </select>
    </label>
    <label>
        Package name
        <input bind:value={packageName} required maxlength="127" spellcheck="false" autocapitalize="none" />
    </label>
    <button type="submit" disabled={busy}>Build and download APK</button>
    {#if downloads.length}
        <div class="downloads">
            {#each downloads as file (file.split)}
                <div>
                    <div class="download-label">
                        <small>{file.split}.apk</small>
                        <small>
                            {formatSize(file.loaded)}{file.total ? ` / ${formatSize(file.total)}` : ""}{file.done
                                ? " · Done"
                                : ""}
                        </small>
                    </div>
                    <progress
                        aria-label={`Downloading ${file.split}.apk`}
                        value={file.total ? file.loaded : undefined}
                        max={file.total}
                    ></progress>
                </div>
            {/each}
        </div>
    {:else if busy}
        <div>
            <small id="build-status" role="status">{progress?.status ?? "Preparing build…"}</small>
            <progress aria-labelledby="build-status" value={progress?.completed} max={progress?.total}></progress>
        </div>
    {/if}
    {#if error}
        <small role="alert">{error}</small>
    {/if}
    {#if download}
        <a href={download.url} download={download.filename}>Save {download.filename}</a>
    {/if}
</form>

<style>
    form,
    label {
        display: grid;
    }

    form {
        gap: 1.25rem;
    }

    label {
        gap: 0.45rem;
        font-weight: 600;
    }

    .downloads {
        display: grid;
        gap: 0.75rem;
    }

    .download-label {
        display: flex;
        justify-content: space-between;
        gap: 0.5rem;
    }

    progress {
        display: block;
        width: 100%;
        accent-color: var(--accent);
    }

    input,
    select,
    button {
        font: inherit;
        min-height: 3rem;
    }

    input,
    select {
        box-sizing: border-box;
        width: 100%;
        padding: 0 0.75rem;
        color: inherit;
        background: var(--surface);
        border: 1px solid light-dark(#787886, #90909e);
        border-radius: 0.4rem;
    }

    button {
        margin-top: 0.5rem;
        color: light-dark(white, #202348);
        background: var(--accent);
        border: 0;
        border-radius: 1.5rem;
        font-weight: 600;
        cursor: pointer;
    }
</style>
