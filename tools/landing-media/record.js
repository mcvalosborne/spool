// Records demo.html frame by frame and writes a Spool cursor track for it.
// Usage: node record.js <out-dir>
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const OUT = process.argv[2];
const W = 1440,
  H = 900,
  FPS = 30,
  DURATION = 12.5;

const easeInOut = (x) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

(async () => {
  fs.mkdirSync(path.join(OUT, "frames"), { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({
    viewport: { width: W, height: H },
    deviceScaleFactor: 2,
  });
  await page.goto("file://" + path.join(__dirname, "demo.html"));
  await page.evaluate(() => document.fonts.ready);

  // Measure targets with the UI in the state the pointer will meet it.
  await page.evaluate(() => render(3.5, 0, 0));
  const newBtn = await page.evaluate(() => elementCenter("new"));
  await page.evaluate(() => render(6.5, 0, 0));
  const createBtn = await page.evaluate(() => elementCenter("create"));
  const field = await page.evaluate(() => elementCenter("field"));
  await page.evaluate(() => render(11, 0, 0));
  const bar = await page.evaluate(() => barCenter(9));

  // Pointer keyframes: [time, x, y]. Moves ease between them.
  const keys = [
    [0.0, 760, 560],
    [1.2, 760, 560],
    [3.6, newBtn[0] - 6, newBtn[1] + 3],
    [4.4, newBtn[0] - 6, newBtn[1] + 3],
    [5.0, field[0] + 120, field[1] + 46],
    [7.0, field[0] + 150, field[1] + 52],
    [7.7, createBtn[0] + 4, createBtn[1] + 2],
    [8.5, createBtn[0] + 4, createBtn[1] + 2],
    [9.9, bar[0] + 2, bar[1]],
    [DURATION, bar[0] + 6, bar[1] + 4],
  ];
  const clicks = [
    { t: 4.0, id: "new" },
    { t: 8.0, id: "create" },
  ];
  const pointer = (t) => {
    for (let i = 0; i < keys.length - 1; i++) {
      const [t0, x0, y0] = keys[i],
        [t1, x1, y1] = keys[i + 1];
      if (t >= t0 && t <= t1) {
        const k = easeInOut((t - t0) / Math.max(t1 - t0, 1e-6));
        // A slight arc, like a hand moving a mouse.
        const arc =
          Math.sin(k * Math.PI) *
          Math.min(40, Math.hypot(x1 - x0, y1 - y0) * 0.08);
        return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k - arc];
      }
    }
    return keys[keys.length - 1].slice(1);
  };

  const samples = [];
  const frames = Math.round(DURATION * FPS);
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    const [x, y] = pointer(t);
    const pressed =
      clicks.find((c) => t >= c.t - 0.05 && t < c.t + 0.15)?.id ?? null;
    await page.evaluate(
      ([t, x, y, p]) => render(t, x, y, p),
      [t, x, y, pressed],
    );
    await page.screenshot({
      path: path.join(OUT, "frames", `f${String(f).padStart(4, "0")}.png`),
    });
    samples.push([+t.toFixed(4), +(x / W).toFixed(5), +(y / H).toFixed(5)]);
  }
  const clickRows = clicks.map((c) => {
    const [x, y] = pointer(c.t);
    return [c.t, +(x / W).toFixed(5), +(y / H).toFixed(5)];
  });
  fs.writeFileSync(
    path.join(OUT, "cursor.json"),
    JSON.stringify({ samples, clicks: clickRows }),
  );
  fs.writeFileSync(
    path.join(OUT, "targets.json"),
    JSON.stringify({ newBtn, createBtn, field, bar, W, H }),
  );
  await browser.close();
  console.log(`recorded ${frames} frames`);
})();
