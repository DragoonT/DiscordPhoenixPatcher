import { patchPhoenixHost } from "../src/lib/apk/native.ts";
import { readFile, writeFile } from "fs/promises";

const arch = (() => {
	switch (process.arch) {
	case "x64": return "x86_64";
	case "arm64": return "arm64-v8a";
	case "arm": return "armeabi-v7a";
	}
})();

const bytes = await readFile("./discord-phoenix");
patchPhoenixHost(bytes, arch);
await writeFile("./discord-phoenix", bytes);
