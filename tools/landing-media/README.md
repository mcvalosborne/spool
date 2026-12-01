# Landing page media

How the pictures and video in `share/public/landing/` were made. Everything
is Spool's own output, so remake them when the app's look changes.

Needs Google Chrome, ffmpeg, and `npm i playwright` in this folder.

1. **Record a demo session.** `demo.html` is a made-up app ("Harbor") whose
   screen is a function of time. `node record.js out` photographs it at
   30 fps (2880×1800) and writes `out/cursor.json`, a Spool cursor track
   with the clicks.
2. **Make a Spool project.** `spoolctl synth project 3`, then replace
   `screen.mov` (encode `out/frames` with ffmpeg) and `cursor.json`, drop the
   camera and mic, set the duration to 12.5 and the screen size to
   2880×1800, and add zooms around the clicks (2.9–4.7 s, 4.9–8.35 s,
   9.3–12.5 s) in `project.json`.
3. **Render.** `spoolctl export project hero-full.mp4 crisp` for the hero,
   and `spoolctl set` + `spoolctl frame` for each background
   (`background=<id>`) and canvas shape (`aspect=16:9|4:3|1:1|9:16`).
4. **Share site shots.** Run a copy of `share/` (not the folder an existing
   `next dev` uses) with `STORAGE_DRIVER=local`, a throwaway
   `SPOOL_DATA_DIR`, demo secrets and `EMAIL_VERIFY=off` on port 4466.
   `node seed.mjs <assets>` uploads the hero and adds demo viewers and
   comments; `node shots.js <assets>` screenshots the viewer page and the
   dashboard. Crop out the Next.js dev badge.
5. Compress (`hero.mp4`: 1920 wide, CRF 23, `+faststart`, no audio; stills
   as JPEG, max 1600 wide) into `share/public/landing/`.
