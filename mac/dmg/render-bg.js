// Renders background.html to background.png (1x) and background@2x.png.
// Usage: node render-bg.js   (needs playwright; uses the system Chrome)
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  for (const scale of [1, 2]) {
    const p = await b.newPage({ viewport: { width: 660, height: 420 }, deviceScaleFactor: scale });
    await p.goto("file://" + path.join(__dirname, "background.html"));
    await p.screenshot({ path: path.join(__dirname, scale === 1 ? "background.png" : "background@2x.png") });
  }
  await b.close();
})();
