// Capture frames of a run in headless Chrome, for checking the look without opening a browser.
//   node scripts/shot.mjs <url> <out_dir> [ms between frames] [frames]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const [url, out, every = "250", count = "16"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
page.on("console", (m) => console.log("console:", m.text()));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto(url);
await page.waitForSelector("canvas.stage");
for (let i = 0; i < Number(count); i++) {
  await page.screenshot({ path: `${out}/f${String(i).padStart(2, "0")}.png` });
  await page.waitForTimeout(Number(every));
}
await browser.close();
