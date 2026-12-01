// Screenshots of the local demo share site: the viewer page and the owner dashboard.
// Usage: node shots.js <assets-dir>
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const A = process.argv[2];
const BASE = "http://localhost:4466";
const id = fs.readFileSync(path.join(A, "demo-id.txt"), "utf8").trim();

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });

  // Viewer: unlock with an email, start playback near the end, pause.
  const viewer = await browser.newPage({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
  });
  await viewer.goto(`${BASE}/v/${id}`);
  const email = viewer.locator('input[type="email"]');
  if (await email.count()) {
    await email.fill("alex@example.com");
    await viewer.keyboard.press("Enter");
    await viewer.waitForLoadState("networkidle");
  }
  await viewer.waitForSelector("video");
  await viewer.evaluate(async () => {
    const v = document.querySelector("video");
    v.muted = true;
    await new Promise((r) =>
      v.readyState >= 2
        ? r()
        : v.addEventListener("loadeddata", r, { once: true }),
    );
    v.currentTime = 10.5;
    await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
  });
  await viewer.waitForTimeout(600);
  await viewer.screenshot({ path: path.join(A, "shot-viewer.png") });

  // Owner: sign in, open the video's dashboard page.
  const owner = await browser.newPage({
    viewport: { width: 1280, height: 1000 },
    deviceScaleFactor: 2,
  });
  await owner.goto(`${BASE}/login`);
  await owner.fill('input[type="password"]', "demo-owner-pass-123456");
  await owner.keyboard.press("Enter");
  await owner.waitForURL(/dashboard/);
  await owner.goto(`${BASE}/dashboard/${id}`);
  await owner.waitForLoadState("networkidle");
  await owner.waitForTimeout(800);
  await owner.screenshot({
    path: path.join(A, "shot-dashboard.png"),
    fullPage: true,
  });
  await browser.close();
  console.log("done");
})();
