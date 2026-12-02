---
title: How to host your team's demo videos on your own domain, and see who watched
description: A step-by-step guide to running your own video share site with Vercel, Neon and Cloudflare R2, so every demo link carries your brand and shows who watched and where they stopped.
date: 2026-12-02
---

You send a prospect a demo. Did they watch it? Did they get to the pricing part, or stop after thirty seconds? Did they forward it to their boss?

Most teams can't answer that. Their demos live on someone else's site, with someone else's logo. The viewing data is a view count, or it's behind a per-person plan.

This guide shows how to host demo videos on your own domain, like `videos.northlight.co`, with real viewing data: who watched, how far they got, and where they stopped. It uses [Spool](https://spool.cam), a free, open-source Mac recorder, and a few services with generous free plans. It takes about half an hour.

![A demo recorded with Spool: the view zooms in on each click by itself](/blog/self-host-demo-videos/zooms.webp)

## What you'll end up with

- **Links on your domain.** `videos.northlight.co/v/k3Fq`, with your logo and colours on the page.
- **Who watched.** Views, people, how far each person got, and the moment most people stop.
- **Comments at the moment.** Viewers pin a question to 1:42, and you get an email.
- **Recordings that look edited.** Zooms that follow your clicks, a background, a camera bubble, and cutting by deleting words from the transcript.
- **Your data, in your accounts.** The videos sit in your storage and the viewing data in your database.

![The share page a viewer sees: captions, chapters, a call-to-action button and comments pinned to moments](/blog/self-host-demo-videos/share-page.webp)

## How the pieces fit

Spool has two parts. The **Mac app** records and edits. The **share site** is a small web app you deploy once. It hosts the links, collects viewing data and sends emails.

The share site leans on four services, each doing one job:

![How the setup fits together: the Mac app uploads to your share site on Vercel, which uses Neon, Cloudflare R2 and Resend; viewers open your link and the video streams from R2](/blog/self-host-demo-videos/architecture.svg)

| Job                                      | Service                                                                     | Why this one                                  |
| ---------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------- |
| Runs the share site                      | [Vercel](https://vercel.com)                                                | Deploys from GitHub in a few clicks           |
| Stores titles, settings and viewing data | [Neon](https://neon.com) (Postgres)                                         | Free plan fits a small site; sleeps when idle |
| Stores the video files                   | [Cloudflare R2](https://www.cloudflare.com/developer-platform/products/r2/) | No fee when people watch                      |
| Sends emails                             | [Resend](https://resend.com)                                                | 3,000 emails a month free                     |

Uploads go straight from your Mac to R2, and videos stream straight from R2 to viewers. The share site never handles the heavy files, which keeps it fast and cheap.

## What it costs

Prices checked in December 2026.

- **[Vercel](https://vercel.com/pricing):** the free Hobby plan is for [personal, non-commercial projects only](https://vercel.com/docs/limits/fair-use-guidelines). A company site needs **Pro, at $20 a month** for one seat. You only need the one seat: your team signs in to the share site, not to Vercel.
- **[Cloudflare R2](https://developers.cloudflare.com/r2/pricing/):** the first 10 GB of storage is free, then $0.015 per GB a month. **Viewing is free**, however many people watch.
- **[Neon](https://neon.com/pricing):** the free plan covers a small share site. The database holds text, not video, so it stays small.
- **[Resend](https://resend.com/pricing):** free up to 3,000 emails a month.
- **Spool:** free and open source. No seats, no watermark.

A worked example: five people each record about 20 five-minute demos a month. That's 100 videos, roughly 10 GB of new storage a month. After a year you're storing about 120 GB, which costs under $2 a month on R2.

**Total: about $22 a month for the whole team**, most of it Vercel Pro. [Loom Business](https://www.loom.com/pricing) for the same five people would be $90 a month ($18 per creator).

## Step by step

You'll need a GitHub account, a domain you can add DNS records to, and accounts on Vercel, Neon and Cloudflare. Keep a password manager open for the secrets.

### 1. Copy the code

Fork [the Spool repository](https://github.com/mcvalosborne/spool) on GitHub. The share site lives in the `share` folder.

### 2. Deploy to Vercel

1. In Vercel, press **Add New → Project** and import your fork.
2. Set **Root Directory** to `share` ([Vercel's guide to subfolders](https://vercel.com/docs/monorepos)). Vercel detects Next.js; leave the build settings alone.
3. Don't deploy yet. Add the settings below first.

### 3. Add a database with Neon

1. In your Vercel project, open **Storage → Create Database** and pick **Neon**. Choose a region near your users. [Neon's Vercel guide](https://neon.com/docs/guides/vercel-overview) has the details.
2. Vercel adds the database address to your project as `DATABASE_URL`.
3. Create the tables from your computer, using that address:

```bash
cd share
DATABASE_URL='postgres://…' npm run db:apply
```

It's safe to run again later; it only adds what's missing.

### 4. Store videos in Cloudflare R2

1. In Cloudflare, open **R2 → Create bucket** and name it `spool`. Leave public access off: Spool hands out short-lived links instead.
2. Open **R2 → Manage API tokens → Create token**, with **Object Read & Write** on that bucket ([Cloudflare's token guide](https://developers.cloudflare.com/r2/api/tokens/)).
3. Add a CORS rule under the bucket's **Settings → CORS policy**, so browsers can play and upload videos ([Cloudflare's CORS guide](https://developers.cloudflare.com/r2/buckets/cors/)). Use your own address:

```json
[
  {
    "AllowedOrigins": ["https://videos.northlight.co"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["Content-Type", "Range"],
    "ExposeHeaders": [
      "Content-Length",
      "Content-Range",
      "Accept-Ranges",
      "ETag"
    ],
    "MaxAgeSeconds": 3600
  }
]
```

### 5. Add the settings

Make three secrets:

```bash
node -e "const c=require('crypto');for(const n of ['SPOOL_API_TOKEN','OWNER_PASSWORD','SESSION_SECRET'])console.log(n+'='+c.randomBytes(32).toString('base64url'))"
```

Then add these in Vercel under **Settings → Environment Variables**, for Production:

| Variable                                              | Value                                           |
| ----------------------------------------------------- | ----------------------------------------------- |
| `SPOOL_API_TOKEN`, `OWNER_PASSWORD`, `SESSION_SECRET` | the three secrets                               |
| `OWNER_NAME`                                          | the name viewers see, e.g. `Northlight`         |
| `PUBLIC_BASE_URL`                                     | `https://videos.northlight.co`                  |
| `STORAGE_DRIVER`                                      | `s3`                                            |
| `S3_ENDPOINT`                                         | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_REGION`                                           | `auto`                                          |
| `S3_BUCKET`                                           | `spool`                                         |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`            | from the R2 token                               |
| `S3_FORCE_PATH_STYLE`                                 | `true`                                          |

Now press **Deploy**.

### 6. Put it on your domain

1. In Vercel, open **Settings → Domains** and add `videos.northlight.co` ([Vercel's domain guide](https://vercel.com/docs/domains/working-with-domains/add-a-domain)).
2. Add the DNS record Vercel shows. If your DNS is on Cloudflare, add a `CNAME` for `videos` pointing to `cname.vercel-dns.com`, and set it to **DNS only** (grey cloud), not proxied.

Give it a few minutes, then open your address. You'll see Spool's home page; add `/login` to sign in with your owner password, or add your logo under **Settings → Brand** and the home page becomes yours.

### 7. Turn on email (optional)

Email lets viewers unlock a video with a code, and tells you when someone comments or finishes.

1. In [Resend](https://resend.com), add your domain under **Domains** and add the DNS records it shows ([Resend's domain guide](https://resend.com/docs/dashboard/domains/introduction)).
2. Create an API key with sending access.
3. In Vercel, add `RESEND_API_KEY` and `EMAIL_FROM` (for example `Northlight <videos@northlight.co>`), then redeploy.

### 8. Connect your Mac

1. [Download Spool](https://spool.cam/download) and open it.
2. In **Settings**, type your address, `https://videos.northlight.co`, and press **Connect**.
3. Your browser opens your share site. Sign in with your owner password and approve the Mac.

Record something, press **Share**, and the link is on your clipboard. Open it in a private window to see what a viewer sees.

## What you see once people watch

Each video gets its own page in your dashboard: views, people, how much they watched on average, and how many reached the end. The chart shows where people stop. If everyone drops at 2:40, that's the slide to fix.

![The viewing data beside the video and its transcript: who watched, how far they got and where they stopped](/blog/self-host-demo-videos/viewing-data.webp)

Turn on **Ask viewers for their email** for a link and you see each viewer's email address, with how far they got. Turn on **Email me** in Settings to hear when a prospect finishes or comments.

Your library sorts into folders, one per client or campaign, and shows each recording's topics at a glance.

![The library: folders down the side, and each recording with its link status and topics](/blog/self-host-demo-videos/library.webp)

## Optional extras

### Your brand on every page

Under **Settings → Brand**, add your logo, colours and font. Every share page then looks like part of your site. The Mac app can also use those colours for a "Your brand" background in recordings.

![A share page carrying a made-up brand's logo, colours and font](/landing/branded.jpg)

### Transcripts and topics

Recordings from the Mac app get a transcript made on your Mac, for free. With your own AI key (Claude, OpenAI, Grok or Gemini), Spool reads each transcript and marks the moments that match your topics, such as "Pricing" or "Feature requests". It also suggests new topics it spots.

![Tagged moments on a video, grouped by topic, with new topics the AI spotted waiting to be added](/blog/self-host-demo-videos/themes.webp)

Across all your demos, that answers questions like "which videos mention pricing?" and "what do customers keep asking for?"

### Recording without a Mac

Away from your Mac, you can record a screen or tab from the share site's dashboard, with an optional camera bubble in Chrome and Edge. Add an [AssemblyAI](https://www.assemblyai.com) or [OpenAI](https://platform.openai.com) key under **Settings → Transcripts** and those recordings get transcripts too, for about [$0.21 an hour of audio](https://www.assemblyai.com/pricing) with AssemblyAI.

![Recording in the browser: pick a folder, the microphone and a camera bubble](/blog/self-host-demo-videos/record.webp)

### Ask Claude about your videos

The share site has an [MCP](https://modelcontextprotocol.io) connector. Add it to Claude and ask things like "who finished the onboarding video this week?" or "make the Q1 roadmap video public and give me the embed code".

## Things to know

- **One owner login per share site.** Teammates' Macs connect with the owner's approval. There are no separate team accounts yet.
- **Recording and editing need a Mac** with macOS 15 or later. Viewers need only a browser.
- **You maintain it.** Updates are a pull from GitHub and a redeploy. The full list of known limits is in the [README](https://github.com/mcvalosborne/spool#known-limits).

The detailed reference, including Google sign-in and running on your own server, is in the [self-hosting guide](https://github.com/mcvalosborne/spool/blob/main/docs/self-hosting.md).
