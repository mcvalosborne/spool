# Spool share

The web half of Spool. The Mac app uploads a finished recording; you get a link `/v/<id>` to send. Viewers watch, comment at a timestamp and react. You see who watched and where they stopped.

One owner. No sign-up. Next.js 16 (App Router), Postgres, and either local files or an S3 bucket.

## Run locally

Needs Node 20.9 or newer (built and tested on Node 22). No database or bucket to set up.

```bash
npm install
npm run dev -- -p 4455
```

The first `npm run dev` writes three secrets to `.env.local` and prints them once. `SPOOL_API_TOKEN` goes into the Mac app. `OWNER_PASSWORD` signs you in at `http://localhost:4455/login`. Run `npm run setup` to see whether the file is complete; delete a line and run it again to rotate that secret.

Local data lives in `.data/` (`pg` = PGlite database, `blobs` = video files). Delete the folder to start clean.

```bash
npm test            # vitest, PGlite + local storage, no setup needed
npm run lint
npm run typecheck
npm run build && npm start
```

`npm start` runs in production mode and refuses to boot unless all three secrets are set and at least 16 characters long. `OWNER_PASSWORD` may be left out once [Sign in with Google](#sign-in-with-google) is set up.

## Environment variables

| Name                   | Required              | Default                       | What it does                                                                                                     |
| ---------------------- | --------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `SPOOL_API_TOKEN`      | yes                   | generated in dev              | Bearer token for the owner API. 16+ characters.                                                                  |
| `OWNER_PASSWORD`       | yes, unless Google    | generated in dev              | Dashboard password. 16+ characters. Changing it signs every browser out. Leave it out to allow only Google.      |
| `SESSION_SECRET`       | yes                   | generated in dev              | HMAC key for cookies. 16+ characters.                                                                            |
| `GOOGLE_CLIENT_ID`     | for Google sign-in    |                               | OAuth client ID from Google Cloud. See [Sign in with Google](#sign-in-with-google).                              |
| `GOOGLE_CLIENT_SECRET` | for Google sign-in    |                               | OAuth client secret from the same client.                                                                        |
| `OWNER_GOOGLE_EMAILS`  | for Google sign-in    |                               | Comma-separated Google addresses allowed to sign in, e.g. `me@example.com`. Case does not matter.                |
| `OWNER_NAME`           | no                    | empty                         | Shown on viewer pages: "NAME shared a recording with you".                                                       |
| `PUBLIC_BASE_URL`      | no                    | request origin                | Origin used to build share links, e.g. `https://share.example.com`.                                              |
| `DATABASE_URL`         | no                    | PGlite in `.data/pg`          | Postgres connection string. The Supabase pooler URI works (prepared statements are off).                         |
| `STORAGE_DRIVER`       | no                    | `local`                       | `local` (files in `.data/blobs`) or `s3`.                                                                        |
| `S3_ENDPOINT`          | with `s3`             |                               | S3 API endpoint (Supabase Storage or Cloudflare R2).                                                             |
| `S3_REGION`            | no                    | `auto`                        | Use your project region for Supabase, `auto` for R2.                                                             |
| `S3_BUCKET`            | with `s3`             |                               | Bucket name. Keep the bucket private.                                                                            |
| `S3_ACCESS_KEY_ID`     | with `s3`             |                               |                                                                                                                  |
| `S3_SECRET_ACCESS_KEY` | with `s3`             |                               |                                                                                                                  |
| `S3_FORCE_PATH_STYLE`  | no                    | `true`                        | Leave on for Supabase and R2.                                                                                    |
| `RESEND_API_KEY`       | no                    |                               | Resend API key. When set, "require email" links confirm the address with a 6-digit code.                         |
| `EMAIL_FROM`           | with `RESEND_API_KEY` |                               | Sender, e.g. `Spool <codes@example.com>`. The domain must be verified in Resend.                                 |
| `EMBED_ORIGINS`        | no                    | any site                      | Space-separated origins allowed to embed `/v/<id>/embed`, e.g. `https://example.com`. Other pages never frame.   |
| `EMAIL_VERIFY`         | no                    |                               | `console` prints codes to the server log. `off` never asks for a code. Overrides the rule below.                 |
| `CRON_SECRET`          | for daily summaries   |                               | 16+ characters. The hourly summary job must send it as `Authorization: Bearer …`. Vercel Cron does this for you. |
| `MAX_UPLOAD_BYTES`     | no                    | 5 GB                          | Largest video accepted.                                                                                          |
| `IP_HASH_SALT`         | no                    | derived from `SESSION_SECRET` | Salt for the IP hash.                                                                                            |
| `SPOOL_DATA_DIR`       | no                    | `./.data`                     | Where local data goes.                                                                                           |

`S3_ENDPOINT` and `S3_BUCKET` are read at build time for the Content-Security-Policy, so set them before `npm run build`.

## Sign in with Google

The owner can sign in with a Google account instead of `OWNER_PASSWORD`. It turns on when `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `OWNER_GOOGLE_EMAILS` are all set. Only the addresses in `OWNER_GOOGLE_EMAILS` get in, and only if Google says the address is verified. Anyone else who signs in with Google is sent back to `/login`.

- **Google and a password**: set both, and `/login` shows the Google button and the password form.
- **Google only**: leave `OWNER_PASSWORD` unset. The password form disappears and `POST /api/owner/login` answers 404.
- **Password only**: leave the Google variables unset. Nothing changes from before.

The Google redirect URI is `PUBLIC_BASE_URL` + `/api/owner/google/callback`, for example `https://share.example.com/api/owner/google/callback`. Set `PUBLIC_BASE_URL`, or the request origin is used. For local development add `http://localhost:4455/api/owner/google/callback` to the same client. Google Cloud Console steps are in [DEPLOY.md](DEPLOY.md#6-sign-in-with-google-optional).

Turning Google on, or changing `OWNER_GOOGLE_EMAILS`, signs every browser out once. Removing an address ends its sessions.

## Email codes

A link with "Ask viewers for their email" on can confirm the address with a one-time code. Which mode runs:

1. `EMAIL_VERIFY=console` or `off`, if set.
2. `RESEND_API_KEY` set: codes are sent through Resend from `EMAIL_FROM`.
3. `npm run dev` (development): codes are printed to the server console, as `[spool] email code for <address>: <code>`.
4. Otherwise (production with no key): off. Any typed address is accepted and shown as unverified.

The dashboard shows "verified" next to addresses that were confirmed with a code.

## Email me

The dashboard's **Email me** box tells you when someone:

- leaves a comment (the email includes it),
- watches a video to the end,
- or watches half of it.

Tick the ones you want; unticked events aren't recorded. Each one counts once per viewing session. When the link asks viewers for their email, the email says who it was; otherwise it says "Someone", with their city when the site runs on Vercel.

Pick how often:

| Option    | What happens                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------- |
| Off       | Nothing is recorded or sent.                                                                                         |
| Each time | One email per event, straight away. Past 12 in an hour, the rest wait for a summary the next day at the chosen hour. |
| Daily     | One email a day at the hour you pick, listing everything since the last one.                                         |
| Weekly    | One email a week, on the day and at the hour you pick.                                                               |

Replies: when the link asked the viewer for their email, replying to the email writes to them. Otherwise the email says replies aren't read, since the sending address doesn't receive mail.

Times are in the time zone of the browser you saved from. A summary with nothing in it isn't sent. **Send a test email** appears once an address is saved.

What it needs:

1. **Resend.** Set `RESEND_API_KEY` and `EMAIL_FROM` (see [Email codes](#email-codes); it is the same setup). Until both are set, the box shows a warning, and events are saved and sent once email works.
2. **An hourly job.** `vercel.json` already calls `/api/cron/digest` at the top of every hour on Vercel; add `CRON_SECRET` and redeploy. Each call checks whether a summary is due in your time zone and sends at most one a day. Vercel's free Hobby plan only allows daily crons: see [DEPLOY.md](DEPLOY.md#5-email-optional) for the change. On any other host, call it yourself every hour:

```bash
# crontab -e
0 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://share.example.com/api/cron/digest
```

The job answers `{"due": true|false, "sent": <n>}` and returns 401 without the right secret. Sent events are deleted after 90 days.

## Pages

| Path              | Who                  | What                                                                                  |
| ----------------- | -------------------- | ------------------------------------------------------------------------------------- |
| `/v/<id>`         | anyone with the link | Player, comments, reactions. Shows a gate form if the link needs a password or email. |
| `/login`          | owner                | Password sign-in.                                                                     |
| `/dashboard`      | owner                | Library, newest first.                                                                |
| `/dashboard/<id>` | owner                | Stats, retention chart, viewers, comments, link settings.                             |

## Owner API

Every call needs `Authorization: Bearer <SPOOL_API_TOKEN>`. Errors are JSON: `{"error": "...", "message": "..."}`.

```bash
export SPOOL=http://localhost:4455
export TOKEN=...   # SPOOL_API_TOKEN from .env.local
```

**Check settings**

```bash
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/health
# {"ok":true,"version":"0.1.0"}
```

**Create a video**

```bash
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Demo","durationSec":6,"width":640,"height":360,"sizeBytes":649000,"contentType":"video/mp4","hasPoster":true}' \
  $SPOOL/api/v1/videos
# 201 {"id":"…22 chars…","shareUrl":"…/v/<id>",
#      "upload":{"url":"…","method":"PUT","headers":{"Content-Type":"video/mp4"}},
#      "posterUpload":{"url":"…","method":"PUT","headers":{"Content-Type":"image/jpeg"}}}
```

`contentType` is `video/mp4`, `video/quicktime` or `video/webm`. `posterUpload` is `null` when `hasPoster` is false.

**Upload.** Send the file with `PUT` to `upload.url` with the returned headers.

- `local` driver: the URL is on this server (`/api/v1/videos/<id>/blob` and `/poster`). Add the bearer header yourself. The response never contains the token. The body is streamed to disk.
- `s3` driver: the URL is a presigned PUT, valid for 1 hour. Do not add the bearer header.

```bash
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: video/mp4" \
  --data-binary @demo.mp4 $SPOOL/api/v1/videos/$ID/blob
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: image/jpeg" \
  --data-binary @poster.jpg $SPOOL/api/v1/videos/$ID/poster
```

**Complete.** Checks the file is in storage, records its real size and turns the link on.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/videos/$ID/complete
# {"id":"…","shareUrl":"…","status":"ready"}     409 upload_missing if the file is not there
```

**Change link settings.** Send any of these fields.

```bash
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"New title","password":"a password","expiresAt":"2027-01-31T23:59:59Z","requireEmail":false,"allowComments":true,"allowDownload":false,"revoked":false}' \
  $SPOOL/api/v1/videos/$ID
```

`password: null` removes the password. `expiresAt: null` removes the expiry. `public` and `description` control search indexing (see [Public videos](../docs/public-videos.md)). The response is the video object.

**Embed code**

```bash
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/videos/$ID/embed   # {embedUrl, public, iframe, full}
```

**List, detail, delete**

```bash
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/videos          # {"videos":[…]} newest first
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/videos/$ID      # video + retention, viewers, comments
curl -X DELETE -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/videos/$ID   # {"id":"…","deleted":true}
```

A video object: `id, shareUrl, title, status, linkStatus (active|revoked|expired|processing), durationSec, width, height, sizeBytes, contentType, hasPoster, hasPassword, expiresAt, requireEmail, allowComments, allowDownload, revoked, createdAt, stats {views, uniqueViewers, avgPercentWatched, completionRate, comments}`. The two rates are fractions from 0 to 1.

**Brand (white-label)**

```bash
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/brand
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Acme","accent":"#5B4CF0","background":"#FFFFFF","text":"#16161D","homeUrl":"https://example.com"}' \
  $SPOOL/api/v1/brand
```

Fields you leave out stay as they are; `""` clears one. See [Put your brand on share links](../docs/branding.md).

## Transcript search

`GET /api/v1/search?q=pricing&video=<id>&limit=10` (bearer token) returns the best-matching passages across transcripts, chapter titles and video titles, each with `atSec`, `chapter`, `snippet` and a `link` that opens the share page at that moment.

## Tags API (used by the Mac app)

- `GET /api/v1/tags` → `{tags: [{id, name, description}], serverTagging}`. `serverTagging` is true when the site tags new videos with the owner's AI key.
- `POST /api/v1/videos/<id>/suggestions` with `{moments: [{tagId, startSec, endSec, quote?}]}` stores AI suggestions, once per video (a second call answers `alreadyTagged: true`).

## MCP server

`POST /api/mcp` is an MCP server (Streamable HTTP, JSON replies) for Claude and other AI apps. It accepts the API token, a connected Mac's token, or a token from the OAuth sign-in at `/oauth/authorize` (discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, registration at `/api/oauth/register`, tokens at `/api/oauth/token`). Tools and setup: [Use Spool from Claude](../docs/mcp.md).

## Viewer API (used by the viewer page)

State-changing calls must come from the same origin.

| Call                                                                | What it does                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v/<id>/unlock` `{password?, email?, code?}`              | Sets the unlock cookie for that video. 8 wrong passwords in 15 minutes gives `429`. With email codes on, `{email, password?}` sends a code and answers `200 {"ok":false,"needsCode":true}`; `{email, code, password?}` unlocks. |
| `GET /api/v/<id>/source`                                            | `{url}` for playback, only past the gate. s3: presigned GET valid 2 hours. local: `/api/v/<id>/stream`.                                                                                                                         |
| `GET /api/v/<id>/stream`                                            | Local driver only. Range-capable stream. Checks the gate on every request.                                                                                                                                                      |
| `GET /api/v/<id>/poster`, `/download`                               | Poster image; file download when the owner allows it.                                                                                                                                                                           |
| `POST /api/v/<id>/events` `{sessionId, type, positionSec, watched}` | Watch tracking. `type` is `start`, `progress` or `end`.                                                                                                                                                                         |
| `GET` / `POST /api/v/<id>/comments` `{name, body, atSec?, kind?}`   | Comments and reactions.                                                                                                                                                                                                         |

Unknown, unfinished, revoked and expired links all give the same 404.

## Security notes

- **Video ids** are 22 characters of base62 from `crypto.randomBytes`, rejection-sampled so no character is more likely than another.
- **Link passwords** are stored as scrypt hashes with a salt per password.
- **Owner API** uses a bearer token compared in constant time. The token is never returned by any endpoint.
- **Google sign-in** is the OAuth 2.0 authorization code flow with `state`, PKCE (S256) and an OpenID `nonce`. They live in a signed, httpOnly cookie for 10 minutes, scoped to `/api/owner/google`, and the cookie is cleared on every callback, so each one works once. The code is exchanged server-side with the client secret. The ID token comes straight from Google's token endpoint over TLS; its `iss`, `aud`, `exp` and `nonce` are checked, then `email_verified` and the allowlist. A successful sign-in sets the same owner cookie as the password.
- **Dashboard login** compares the password in constant time and is rate-limited in the database (8 failed tries per 15 minutes per IP hash). Unlock attempts have the same limit per video and IP hash.
- **Cookies** are httpOnly, SameSite=Lax, Secure in production, and signed with HMAC-SHA256. The unlock cookie is tied to one video and to its current password, so changing the password locks earlier viewers out.
- **CSRF**: every state-changing viewer and dashboard request checks that `Origin` matches the host.
- **Gated videos** put nothing in the HTML before unlock: no title, poster or video URL. The stream, poster, comments and events routes check the gate on every request.
- **Email codes** (when a sender is configured): 6 digits from `crypto.randomInt`, stored only as an HMAC, valid 10 minutes, single use, dead after 5 wrong tries, replaced by any new request. The link password is checked before any mail is sent. Sends are limited to 5 per 15 minutes per video and IP hash, and 3 per video and address. The answer to "send a code" is the same for every address. Only a code-verified email unlocks the video while codes are on.
- **Dead links** (unknown, revoked, expired, still uploading) all return the same page and the same JSON.
- **Open Graph tags** are only set for links with no password and no email gate. Gated links get a generic title.
- **Headers on every route except the landing page**: `X-Robots-Tag: noindex, nofollow`. On every route: `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, a Content-Security-Policy (self, plus the S3 origin for media), and a `Permissions-Policy`. `/robots.txt` allows only the landing page.
- **Startup check**: in production the app will not start if `SPOOL_API_TOKEN`, `OWNER_PASSWORD` or `SESSION_SECRET` is missing or under 16 characters. `OWNER_PASSWORD` may be missing when Google sign-in is fully set up. It also will not start with only some of the Google variables set.
- **Input**: every request body is validated with zod. All SQL is parameterised.
- **Viewer privacy**: the raw IP is never stored. Sessions keep a salted SHA-256 hash, coarse device, browser and OS, and country and city when the host supplies them.
- **Comments** are rendered as plain text, capped at 2000 characters (name 60) and rate-limited per IP hash.
- **Database**: row level security is on for every table with no policies, so Supabase's REST API exposes nothing. The app connects directly as the table owner.
- **Owner views** are not counted. The viewer page says so when you are signed in.
- **Uploads** on the local driver are streamed to disk and cut off at `MAX_UPLOAD_BYTES`.

The CSP allows inline scripts (`'unsafe-inline'`) because Next.js needs them without a per-request nonce. No user content is ever rendered as HTML.

## Deploying

See [DEPLOY.md](./DEPLOY.md).
