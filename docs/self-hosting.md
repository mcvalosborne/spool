# Host Spool yourself

Spool is a Mac app plus a share site that you run. Everything you share (videos, viewing data, comments, emails) lives on your site, in your database and your storage. Nothing passes through spool.cam once the app points at your address.

## What you need

- A Mac on macOS 15 or later.
- Somewhere to run the share site, a Next.js app:
  - **Vercel**, with a Postgres database and a private S3-compatible bucket (Cloudflare R2 or Supabase Storage), or
  - **your own server** with Node 20.9+ and a disk. A database is optional there: the site has one built in.
- A domain, if you want links on your own address.
- Optional: a [Resend](https://resend.com) account for emails.

| Setup                    | Good for                | Database                    | Video files          |
| ------------------------ | ----------------------- | --------------------------- | -------------------- |
| Your Mac (`npm run dev`) | Trying it out           | Built in (`.data/pg`)       | `.data/blobs`        |
| Your own server          | A small always-on site  | Built in, or `DATABASE_URL` | A folder on disk     |
| Vercel                   | No server to look after | Postgres via `DATABASE_URL` | S3 bucket (required) |

Vercel can't hold uploads on disk and rejects request bodies over 4.5 MB, so on Vercel the Mac app uploads straight to your bucket. See [Why uploads go straight to storage](../share/DEPLOY.md#why-uploads-go-straight-to-storage).

## 1. Get the Mac app

Build it from this repository:

```bash
cd mac && ./build-app.sh --install && open /Applications/Spool.app
```

The first recording asks for Screen Recording, Camera and Microphone. After allowing Screen Recording, quit and reopen Spool.

A build from source has no in-app updates and no default site: Settings › Share site asks for your address. To ship updates to your own users, generate a Sparkle key pair and build with:

```bash
SPOOL_APPCAST_URL=https://share.example.com/appcast.xml \
SPOOL_UPDATE_KEY=<your Sparkle public key> \
SPOOL_DEFAULT_SITE=https://share.example.com \
./build-app.sh
```

A build downloaded from spool.cam works with any share site too. It checks spool.cam once a day for app updates; nothing else goes there.

## 2. Run the share site

**To try it on your Mac:**

```bash
cd share && npm install && npm run dev -- -p 4455
```

The first run writes three secrets to `share/.env.local` and prints them once. `OWNER_PASSWORD` signs you in at `http://localhost:4455/login`.

**Sign in with Google (optional):** set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `OWNER_GOOGLE_EMAILS` (the addresses allowed in). The redirect URI to register with Google is your site address + `/api/owner/google/callback`. See [Sign in with Google](../share/DEPLOY.md#6-sign-in-with-google-optional) for the Google Cloud Console steps. With Google set up, `OWNER_PASSWORD` is optional.

**On your own server:** set the secrets and run it in production mode. See [Running on your own server](../share/DEPLOY.md#running-on-your-own-server-instead).

**On Vercel:** follow [Deploy to Vercel](../share/DEPLOY.md), steps 1 to 4.

Every setting is listed in [Environment variables](../share/README.md#environment-variables). The three secrets must be at least 16 characters, or the site won't start in production.

## 3. Connect the Mac app

In **Spool › Settings**:

1. Open **Advanced: your own site or a pasted token** and set the address to your site, such as `https://share.example.com`.
2. Press **Connect**. Your browser opens your site; sign in (with Google or `OWNER_PASSWORD`) and approve this Mac.

Each Mac gets its own token, kept in its Keychain and listed under Settings → **Connected** on your dashboard, where you can disconnect it. All connected Macs see the same videos under **Shared links** in the library.

Then press **Share link** in the editor. The upload finishes, the link is copied, and the video appears on your `/dashboard`.

## 4. Turn on email (optional)

Email does two things:

- **Email codes.** Links that ask for an email can confirm it with a 6-digit code.
- **Email me.** You get an email when someone comments, finishes a video or watches half, straight away or as a daily or weekly summary at a time you pick.

Both need `RESEND_API_KEY`, and `EMAIL_FROM` on a domain you have verified in Resend. Summaries also need a job that calls the site every hour with `CRON_SECRET`. On Vercel that job is already set up in `vercel.json`. Elsewhere, add it to your crontab:

```bash
0 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://share.example.com/api/cron/digest
```

Then on the dashboard, under Settings → **Email me**, pick how often and what to hear about, enter your address and press **Save**, then type the 6-digit code sent to it (a new address is only used once it's confirmed; Google sign-in addresses need no code). **Send a test email** checks delivery. Details: [Email me](../share/README.md#email-me) and [Email codes](../share/README.md#email-codes).

## What is stored, and where

| What                                                            | Where                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| Video files and poster pictures                                 | Your bucket, or `.data/blobs` on your server                       |
| Titles, captions, chapters, transcripts, link settings          | Your database                                                      |
| Views, how far each viewer got, button clicks                   | Your database                                                      |
| Comments, reactions, viewer names and emails (when a link asks) | Your database                                                      |
| Viewer IP addresses                                             | Never stored. Only a salted hash, used to count people             |
| Viewer city and country                                         | Only on Vercel, from Vercel's request headers                      |
| Recordings and their raw tracks                                 | Your Mac, in `~/Movies/Spool`. Only the finished video is uploaded |
| Transcription                                                   | Done on your Mac, with no outside service                          |
| Emails to you                                                   | Sent through your Resend account                                   |

Share links, the dashboard and the API are kept out of search engines. Only the landing page can be indexed.

## Updating

```bash
git pull
cd share && npm run db:apply     # with DATABASE_URL set; safe to run every time
```

Then redeploy (Vercel deploys on push), or rebuild and restart on your server. Rebuild the Mac app with `./build-app.sh --install`.

## When something is wrong

| What you see                                                          | Look at                                                                                                                                                                                     |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The site won't start in production                                    | One of the three secrets is missing or under 16 characters, or `RESEND_API_KEY` is set without `EMAIL_FROM`.                                                                                |
| Connect does nothing, or the upload fails                             | The address in Spool's settings, and that `/api/v1/health` answers. **Test connection** under Advanced checks it.                                                                           |
| The link plays nothing, with a blocked request in the browser console | The bucket is missing from the Content-Security-Policy (rebuild with the `S3_*` settings) or, on R2, from its CORS rule. See [Deploy to Vercel](../share/DEPLOY.md#option-b-cloudflare-r2). |
| **Email me** shows a warning                                          | `RESEND_API_KEY` or `EMAIL_FROM` is not set. Events are kept and sent once it is.                                                                                                           |
| The summary never arrives                                             | `CRON_SECRET` is missing, or no job calls `/api/cron/digest`. Run the `curl` above by hand: it should answer `{"due": …, "sent": …}`. It only sends during the hour you picked.             |
