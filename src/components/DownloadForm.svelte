<script lang="ts">
    import { onDestroy, onMount } from "svelte";

    import { defaultPackage, validatePackage } from "../lib/apk/manifest.ts";
    import { generateKey } from "../lib/apk/sign.ts";
    import { detectAndroidArchitecture } from "../lib/architecture.ts";
    import type { BuildMessage, BuildRequest, SplitProgress } from "../lib/build.worker.ts";
    import type { Progress } from "../lib/progress.ts";
    import { saveDownload } from "../lib/saveDownload.ts";
    import { architectures, densities, languages } from "../lib/splits.ts";

    const localKeyStorage = "discord-phoenix-patcher-local-signing-key";

    let architecture = $state("arm64_v8a");
    let architectureEdited = false;
    let density = $state("xxhdpi");
    let language = $state("en");
    let packageName = $state(defaultPackage);
    let downloads = $state<SplitProgress[]>([]);
    let progress = $state<Progress>();
    let error = $state("");
    let busy = $state(false);
    let usingLocalKey = $state(false);
    let generatingKey = $state(false);
    let download = $state<{ url: string; filename: string }>();
    let worker: Worker | undefined;

    function readLocalKey(): string | null {
        try {
            return localStorage.getItem(localKeyStorage);
        } catch {
            return null;
        }
    }

    function updateSigningStatus(event: StorageEvent) {
        if (event.key === localKeyStorage || event.key === null) {
            usingLocalKey = readLocalKey() !== null;
        }
    }

    function clearDownload() {
        if (download) {
            URL.revokeObjectURL(download.url);
            download = undefined;
        }
    }

    async function generateLocalKey() {
        if (busy || generatingKey) {
            return;
        }
        generatingKey = true;
        error = "";
        try {
            await navigator.locks.request(localKeyStorage, async () => {
                if (localStorage.getItem(localKeyStorage) === null) {
                    const key = await generateKey();
                    localStorage.setItem(localKeyStorage, JSON.stringify(key));
                }
            });
            usingLocalKey = true;
            clearDownload();
        } catch {
            error = "Could not generate and save a local signing key in this browser.";
        } finally {
            generatingKey = false;
        }
    }

    function finish() {
        worker?.terminate();
        worker = undefined;
        busy = false;
        downloads = [];
        progress = undefined;
    }

    function submit(event: SubmitEvent) {
        event.preventDefault();
        if (busy || generatingKey) {
            return;
        }
        busy = true;
        error = "";
        clearDownload();
        try {
            validatePackage(packageName);
            const savedKey = readLocalKey();
            usingLocalKey = savedKey !== null;
            const key: JsonWebKey | undefined = savedKey === null ? undefined : JSON.parse(savedKey);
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
                    download = saveDownload(data.apk, data.filename);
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
        clearDownload();
    });

    onMount(async () => {
        usingLocalKey = readLocalKey() !== null;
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

<svelte:window onstorage={updateSigningStatus} />

<form onsubmit={submit}>
    <div class="form-fields">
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
    </div>
    <details class="signing">
        <summary>APK signing <small aria-live="polite">{usingLocalKey ? "Local key" : "Shared key"}</small></summary>
        <div class="signing-options">
            <p>
                <strong>Shared key (default).</strong> Updates work across browsers, even after you clear site data. It's
                less secure because anyone can use the shared key to sign an APK that Android could accept as an update.
            </p>
            <p id="local-key-warning">
                <strong>Local key.</strong> Your browser creates and saves a key just for you. Android refuses updates signed
                with a different key. If you switch keys or lose your local key by clearing this site's data, you'll need
                to uninstall and reinstall the app.
            </p>
            {#if !usingLocalKey}
                <button
                    type="button"
                    onclick={generateLocalKey}
                    disabled={busy || generatingKey}
                    aria-describedby="local-key-warning"
                >
                    {generatingKey ? "Generating local signing key…" : "Generate local signing key"}
                </button>
            {/if}
        </div>
    </details>
    <button type="submit" disabled={busy || generatingKey}>Build and download APK</button>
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
    .signing {
        border: 1px solid var(--border);
        border-radius: 0.5rem;
    }

    summary {
        padding: 0.75rem;
        border-radius: inherit;
        font-weight: 600;
        cursor: pointer;
    }

    summary small {
        margin-inline-start: 0.5rem;
        color: var(--muted);
        font-weight: 400;
    }

    .signing-options {
        display: grid;
        gap: 0.75rem;
        padding: 0 0.75rem 0.75rem;
        font-size: 0.875rem;
        line-height: 1.5;
    }

    .signing-options p {
        margin: 0;
    }

    .signing-options button {
        justify-self: start;
        border: 1px solid var(--accent);
        background: transparent;
        color: var(--accent);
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
</style>
