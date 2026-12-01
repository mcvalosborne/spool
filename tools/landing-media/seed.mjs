// Fills the local demo share site with one video, a handful of viewers and comments.
// Usage: node seed.mjs <assets-dir>
import fs from "node:fs";
import path from "node:path";

const BASE = "http://localhost:4466";
const TOKEN = "demo-token-1234567890abcd";
const A = process.argv[2];
const auth = { Authorization: `Bearer ${TOKEN}` };

async function call(method, url, { headers = {}, body } = {}) {
  const res = await fetch(BASE + url, { method, headers, body, redirect: "manual" });
  const text = await res.text();
  if (res.status >= 400) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 200)}`);
  return { res, json: text ? JSON.parse(text) : null };
}

const video = fs.readFileSync(path.join(A, "hero.mp4"));
const poster = fs.readFileSync(path.join(A, "hero.jpg"));
const { json: created } = await call("POST", "/api/v1/videos", {
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({
    title: "Harbor: building a new report",
    durationSec: 12.5,
    width: 1920,
    height: 1080,
    sizeBytes: video.length,
    contentType: "video/mp4",
    hasPoster: true,
  }),
});
const id = created.id;
await call("PUT", new URL(created.upload.url).pathname, { headers: { ...auth, "Content-Type": "video/mp4" }, body: video });
await call("PUT", new URL(created.posterUpload.url).pathname, { headers: { ...auth, "Content-Type": "image/jpeg" }, body: poster });
await call("POST", `/api/v1/videos/${id}/complete`, { headers: auth });
await call("PATCH", `/api/v1/videos/${id}`, {
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({ requireEmail: true, allowComments: true }),
});

// Viewers: email, place, device, and the parts they watched.
const viewers = [
  { email: "priya@example.com", city: "London", country: "GB", ua: "Mac", watched: [[0, 12.5]] },
  { email: "sam@example.com", city: "Manchester", country: "GB", ua: "iPhone", watched: [[0, 12.5]] },
  { email: "lena@example.com", city: "Berlin", country: "DE", ua: "Windows", watched: [[0, 9.4]] },
  { email: "marco@example.com", city: "Milan", country: "IT", ua: "Mac", watched: [[0, 6.1]] },
  { email: "jordan@example.com", city: "New York", country: "US", ua: "Mac", watched: [[0, 12.5], [4, 8.5]] },
  { email: "aiko@example.com", city: "Toronto", country: "CA", ua: "iPad", watched: [[0, 11.8]] },
  { email: "tom@example.com", city: "Dublin", country: "IE", ua: "Windows", watched: [[0, 3.2]] },
];
const UA = {
  Mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  iPhone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iPad: "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  Windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
const comments = {
  "priya@example.com": { name: "Priya", body: "Love how quick the new report flow is.", atSec: 8.4 },
  "jordan@example.com": { name: "Jordan", body: "Can we default the metric to Revenue?", atSec: 6.2 },
  "lena@example.com": { name: "Lena", body: "🎉", atSec: 11.0, kind: "reaction" },
};

let n = 0;
for (const v of viewers) {
  n++;
  const base = { Origin: BASE, "User-Agent": UA[v.ua], "x-forwarded-for": `203.0.113.${n}`, "x-vercel-ip-city": v.city, "x-vercel-ip-country": v.country };
  const { res } = await call("POST", `/api/v/${id}/unlock`, {
    headers: { ...base, "Content-Type": "application/json" },
    body: JSON.stringify({ email: v.email }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const h = { ...base, Cookie: cookie, "Content-Type": "application/json" };
  const sessionId = `demo-session-${n}-${"x".repeat(12)}`;
  const end = Math.max(...v.watched.map((w) => w[1]));
  await call("POST", `/api/v/${id}/events`, { headers: h, body: JSON.stringify({ sessionId, type: "start", positionSec: 0, watched: [] }) });
  await call("POST", `/api/v/${id}/events`, {
    headers: h,
    body: JSON.stringify({ sessionId, type: end >= 12.4 ? "end" : "progress", positionSec: end, watched: v.watched }),
  });
  const c = comments[v.email];
  if (c) await call("POST", `/api/v/${id}/comments`, { headers: h, body: JSON.stringify(c) });
}
fs.writeFileSync(path.join(A, "demo-id.txt"), id);
console.log("seeded", id);
