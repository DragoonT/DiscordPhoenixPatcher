<script>
    import { onMount } from "svelte";

    import { architectures, densities, languages } from "../lib/splits.js";

    let architecture = $state("arm64_v8a");
    let density = $state("xxhdpi");
    let language = $state("en");
    let submitted = $state(false);

    onMount(() => {
        for (const locale of navigator.languages) {
            const code = locale.split("-")[0].toLowerCase();
            if (Object.hasOwn(languages, code)) {
                language = code;
                break;
            }
        }

        density = window.devicePixelRatio * 160 < 360 ? "hdpi" : "xxhdpi";
    });
</script>

<form action="/api/download" method="get" onsubmit={() => (submitted = true)}>
    <label>
        Architecture
        <select name="architecture" bind:value={architecture}>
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
    <button type="submit">Build and download APK</button>
    {#if submitted}
        <small role="status">The download starts when the APK is ready. This can take a few minutes.</small>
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

    select,
    button {
        font: inherit;
        min-height: 3rem;
    }

    select {
        width: 100%;
        padding: 0 0.75rem;
        color: inherit;
        background: white;
        border: 1px solid #787886;
        border-radius: 0.4rem;
    }

    button {
        margin-top: 0.5rem;
        color: white;
        background: #494fa5;
        border: 0;
        border-radius: 1.5rem;
        font-weight: 600;
        cursor: pointer;
    }
</style>
