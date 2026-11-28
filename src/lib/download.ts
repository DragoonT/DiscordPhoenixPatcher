import { setTimeout } from "node:timers/promises";

import { tracker } from "./splits.ts";

export async function downloadSplit(version: number, split: string, signal?: AbortSignal): Promise<Response> {
    const url = `${tracker}/download/${version}/${split}`;
    let response = await fetch(url, { signal });

    // A fresh tracker redirect can select another Google CDN host.
    for (const delay of [250, 500, 1000]) {
        if (response.status !== 503) {
            break;
        }
        await response.body?.cancel();
        await setTimeout(delay, undefined, { signal });
        response = await fetch(url, { signal });
    }

    return response;
}
