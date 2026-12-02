# Spool

Record your screen and face on a Mac, make it look edited in minutes, and share it as a link from a site you own. You see who watched, where they stopped and what they clicked.

<p align="center">
  <a href="https://spool.cam/#tour"><img src="docs/media/tour-preview.webp" width="880" alt="Spool in use: zooms that follow the pointer, cutting a word from the transcript, changing the video's shape, a side-by-side camera layout, and a viewer picking 1.5× speed and reacting."></a>
</p>
<p align="center"><a href="https://spool.cam/#tour"><b>▶ Watch the two-minute tour</b></a> · <a href="share/public/landing/tour.mp4">download it (MP4)</a></p>

Spool has two parts:

- **`mac/`, the Mac app** (Swift, macOS 15+). Records, edits, exports and uploads.
- **`share/`, the share site** (Next.js). Hosts the links, comments, viewing data and emails, with a browser recorder for when you're away from your Mac. You run your own copy.

## What it does

**Record**

- A full screen or one window, with camera, microphone and computer sound, each kept as its own track.
- A floating bar to pause, shrink it, or press **Retake** to cut the last 10 seconds and say it again.

**Make it look edited**

- Backgrounds, padding, rounded corners and shadow. Wide, classic, square or vertical shapes, with the whole screen always in frame.
- Zooms that follow the pointer, click effects (ring, pulse or spotlight) and a pointer Spool draws itself.
- Camera as a bubble, full screen or side by side, for any stretch.
- Cut the video by deleting words from the transcript, made on your Mac. One click removes pauses or filler words.
- Speed up slow stretches. Captions drawn into the video or switched on by viewers.

**Share**

- One click uploads to your site and copies the link. Add a password, or ask viewers for their email.
- Viewers get chapters, captions, playback speed, comments and reactions pinned to a moment, and an optional button such as "Book a call".
- Sort recordings into folders. The Mac app and the site stay in step.

**Away from your Mac? Record in the browser**

- Record a screen, window or tab from your share site's dashboard. No zooms or editing, but the same links, settings and viewer data.

**See who watched**

- Views, how far each person got, where people stop, and button clicks, next to the video and its transcript.
- Optional emails when someone comments, finishes or watches half, straight away or as a daily or weekly summary at a time you pick.

Recordings live in `~/Movies/Spool`, one folder each. The raw tracks are never changed; edits are stored in `project.json`.

## Known limits

- **Sharing needs your own share site.** Recording, editing and exporting work straight away. Links come from a share site you host yourself (free, about half an hour to set up: see [Host Spool yourself](docs/self-hosting.md)). There's no hosted version yet.
- **One owner per share site.** No team accounts yet.
- **Folders sync one way,** from the Mac app to the share site. Renaming or deleting a folder on the site doesn't change it in the Mac app.
- **Browser recordings are plain.** No automatic zooms or editing: those need the Mac app.
- **The camera bubble in browser recordings works in Chrome and Edge only.** Safari and Firefox record the screen without it.
- **Firefox records WebM,** which the Mac app can't import. Chrome, Edge and Safari record MP4.
- **Transcripts on the share site need an AssemblyAI or OpenAI key.** OpenAI takes files up to 25 MB, a few minutes of screen video; AssemblyAI has no practical limit. Recordings from the Mac app get free on-device transcripts instead.
- **AI tagging needs your own key** (Claude, OpenAI, Grok or Gemini), or Apple Intelligence on your Mac.
- **The Mac app needs macOS 15 or later.**

## Get started

```bash
# Mac app: needs only the Xcode Command Line Tools (ffmpeg is optional: brew install ffmpeg)
cd mac && ./build-app.sh --install && open /Applications/Spool.app

# Share site on your Mac, to try it: no database or bucket needed
cd share && npm install && npm run dev -- -p 4455
```

The first `npm run dev` prints a dashboard password and an upload token. In **Spool › Settings**, open **Advanced**, set the address to `http://localhost:4455` and press **Connect**.

To put the share site on your own domain, follow [Host Spool yourself](docs/self-hosting.md).

## Documentation

| Guide                                               | What's in it                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [Host Spool yourself](docs/self-hosting.md)         | The whole setup: Mac app, share site, connecting them, email, what is stored where. |
| [Deploy to Vercel](share/DEPLOY.md)                 | Step by step: database, storage bucket, secrets, domain, checks.                    |
| [Share site reference](share/README.md)             | Every setting, the owner and viewer APIs, security notes.                           |
| [Email me](share/README.md#email-me)                | Emails when someone watches or comments, and the summary job.                       |
| [Your brand on share links](docs/branding.md)       | Logo, name, colours and domain. Includes a prompt for Claude Design.                |
| [Public videos and embeds](docs/public-videos.md)   | Let search engines find a video, show its transcript, embed it on your site.        |
| [Tag moments](docs/tags.md)                        | Mark themes across transcripts, review AI suggestions, see where topics come up.    |
| [Use Spool from Claude](docs/mcp.md)               | MCP connector: ask Claude about your videos, change links, get embed code.          |
| [Landing page media](tools/landing-media/README.md) | How the pictures and video on the landing page are made.                            |

## Building and checks

```bash
cd mac && swift build            # app and spoolctl, a command-line tool for checks
cd share && npm test && npm run lint && npm run typecheck
```

Macs on macOS 15 or later. `build-app.sh` signs with the "Spool Local Signing" certificate in the login Keychain when it exists, so macOS keeps the app's Screen Recording permission across rebuilds. Without it the app is signed ad hoc and macOS asks again after every rebuild. Set `SPOOL_SIGN_IDENTITY` to use another certificate.

A build from source leaves in-app updates off and asks for your share site's address. See [Self-hosting](docs/self-hosting.md#1-get-the-mac-app) to turn updates on with your own feed.

`design/` holds the original mockups.

## Support it

Spool is free. If it saves you a subscription, you can [chip in what you like](https://spool.cam/tip).

## Licence

MIT. See [LICENSE](LICENSE).
