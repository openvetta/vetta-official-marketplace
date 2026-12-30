// Renders the raster art in images/ from the canvas pages next to this file.
// Needs a Chromium binary (CHROME_BIN) and cwebp on PATH: CHROME_BIN=/path/to/chrome node art/build.mjs
// images/snow-globe.svg is hand-written and is its own source; icons/winter-knit.png comes from winter-knit-icon.py. This folder is not packed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const chrome = process.env.CHROME_BIN;
if (!chrome) throw new Error("Set CHROME_BIN to a Chromium or Chrome binary.");

const here = fileURLToPath(new URL(".", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "winter-art-"));
const pages = [
	{ name: "winter-cabin", size: "2560,1600", quality: "84" },
	{ name: "winter-sweater", size: "672,620", quality: "88" },
];
try {
	for (const { name, size, quality } of pages) {
		for (const mode of ["dark", "light"]) {
			const png = join(temp, `${name}-${mode}.png`);
			execFileSync(chrome, [
				"--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
				`--window-size=${size}`, "--virtual-time-budget=20000", `--screenshot=${png}`,
				`${pathToFileURL(join(here, `${name}.html`))}#${mode}`,
			], { stdio: "ignore" });
			execFileSync("cwebp", ["-quiet", "-m", "6", "-q", quality, png, "-o", join(here, "../images", `${name}-${mode}.webp`)]);
		}
	}
} finally {
	rmSync(temp, { recursive: true, force: true });
}
