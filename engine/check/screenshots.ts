import fs from "node:fs";
import { chromium } from "@playwright/test";

// The screenshots of `nemo check --report`, made small enough to embed: each PNG Playwright took
// is drawn at most SCREENSHOT_WIDTH CSS pixels wide (at scale 1) in Chromium and taken again as a
// JPEG, so a check of ten pages on two devices stays a few MB. Chromium is already there: the
// check ran in it.

/** The widest an embedded screenshot is, in pixels. */
export const SCREENSHOT_WIDTH = 900;
/** The JPEG quality of an embedded screenshot (0-100). */
export const SCREENSHOT_QUALITY = 70;

/** Each screenshot (key → PNG file) as a JPEG data URI; one that cannot be read is left out. */
export async function compressScreenshots(
  files: ReadonlyMap<string, string>
): Promise<Map<string, string>> {
  const compressed = new Map<string, string>();
  if (files.size === 0) {
    return compressed;
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const [key, file] of files) {
      let png: string;
      try {
        png = fs.readFileSync(file).toString("base64");
      } catch {
        continue;
      }
      await page.setContent(
        `<style>body{margin:0}img{display:block;max-width:${SCREENSHOT_WIDTH}px;height:auto}</style><img src="data:image/png;base64,${png}">`,
        { waitUntil: "load" }
      );
      const image = page.locator("img");
      const loaded = await image.evaluate(
        (element) =>
          element instanceof HTMLImageElement && element.naturalWidth > 0
      );
      if (!loaded) {
        continue;
      }
      const box = await image.boundingBox();
      if (box !== null) {
        await page.setViewportSize({
          width: Math.max(1, Math.ceil(box.width)),
          height: Math.max(1, Math.ceil(box.height)),
        });
      }
      const jpeg = await image.screenshot({
        type: "jpeg",
        quality: SCREENSHOT_QUALITY,
      });
      compressed.set(key, `data:image/jpeg;base64,${jpeg.toString("base64")}`);
    }
  } finally {
    await browser.close();
  }
  return compressed;
}
